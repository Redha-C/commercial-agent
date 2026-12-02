import {
  getMasterProfile,
  getMissionById,
  logAuditEvent,
  recordTelegramReceipt,
  saveRevision,
  updateMissionStatus,
} from './db.ts';
import { reviseCvForMission } from './geminiAgents.ts';
import {
  answerTelegramCallback,
  dispatchToVpsWorker,
  sendTelegramTextMessage,
  sendTelegramValidationAlert,
} from './integrations.ts';
import type {
  CvRevision,
  DispatchReceipt,
  MasterProfile,
  Mission,
  MissionStatus,
  TelegramReceipt,
} from '../src/shared/types.ts';

interface TelegramUpdate {
  update_id?: number;
  callback_query?: {
    id: string;
    data?: string;
    message?: {
      chat?: { id?: number | string };
    };
  };
  message?: {
    text?: string;
    chat?: { id?: number | string };
  };
}

export interface PendingTelegramMissionUpdate {
  missionId: string;
  updatedAt: string;
  status?: MissionStatus;
  latestRevision?: CvRevision | null;
  revisions?: CvRevision[];
  telegramSentAt?: string | null;
  lastTelegramReceipt?: TelegramReceipt | null;
  vpsDispatchReceipt?: DispatchReceipt | null;
}

// Live Firestore mission + profile context cached when alerts/revisions are dispatched
const liveMissionContext = new Map<string, { mission: Mission; profile: MasterProfile }>();
const pendingTelegramUpdates = new Map<string, PendingTelegramMissionUpdate>();

// Tracks which mission the authorized owner is currently sending correction feedback for
const pendingCorrectionByChat = new Map<string, string>();
let pollingStarted = false;
let lastUpdateOffset = 0;

export function registerLiveMissionContext(mission: Mission, profile: MasterProfile): void {
  if (!mission?.id || !profile?.fullName) return;
  liveMissionContext.set(mission.id, { mission, profile });
}

export function listPendingTelegramUpdates(): PendingTelegramMissionUpdate[] {
  return Array.from(pendingTelegramUpdates.values());
}

export function acknowledgePendingTelegramUpdates(missionIds: string[]): void {
  for (const id of missionIds) {
    pendingTelegramUpdates.delete(id);
  }
}

function queuePendingUpdate(update: PendingTelegramMissionUpdate): void {
  const existing = pendingTelegramUpdates.get(update.missionId);
  pendingTelegramUpdates.set(update.missionId, {
    ...(existing ?? {}),
    ...update,
  });
}

function resolveMissionAndProfile(missionId: string): {
  mission: Mission | null;
  profile: MasterProfile;
  fromLiveCache: boolean;
} {
  const cached = liveMissionContext.get(missionId);
  if (cached) {
    return {
      mission: cached.mission,
      profile: cached.profile,
      fromLiveCache: true,
    };
  }
  return {
    mission: getMissionById(missionId),
    profile: getMasterProfile(),
    fromLiveCache: false,
  };
}

export async function processTelegramUpdate(
  update: TelegramUpdate,
  appBaseUrl: string
): Promise<{ handled: boolean; unauthorized?: boolean }> {
  const expectedChatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!expectedChatId) return { handled: false };

  // 1. Handle inline keyboard button taps ("Validate before applying" / "Request corrections")
  if (update.callback_query && typeof update.callback_query.data === 'string') {
    const cb = update.callback_query;
    const incomingChatId = String(cb.message?.chat?.id ?? '');
    if (incomingChatId !== expectedChatId) {
      return { handled: false, unauthorized: true };
    }

    const data = cb.data ?? '';

    if (data.startsWith('validate:')) {
      const missionId = data.slice('validate:'.length).trim();
      const { mission, profile, fromLiveCache } = resolveMissionAndProfile(missionId);
      if (!mission || !mission.latestRevision) {
        await answerTelegramCallback(cb.id, 'Mission or tailored CV not found.');
        return { handled: true };
      }

      if (mission.status === 'applied' || mission.status === 'validated_applying') {
        await answerTelegramCallback(cb.id, 'Already validated & dispatched.');
        return { handled: true };
      }

      try {
        const receipt = await dispatchToVpsWorker(mission, mission.latestRevision, profile);
        const nextStatus: MissionStatus =
          receipt.mode === 'vps_worker' && receipt.workerStatus === 'queued'
            ? 'validated_applying'
            : 'applied';

        const updatedMission: Mission = {
          ...mission,
          status: nextStatus,
          vpsDispatchReceipt: receipt,
          updatedAt: new Date().toISOString(),
        };
        liveMissionContext.set(mission.id, { mission: updatedMission, profile });
        queuePendingUpdate({
          missionId: mission.id,
          updatedAt: updatedMission.updatedAt,
          status: nextStatus,
          vpsDispatchReceipt: receipt,
        });

        if (!fromLiveCache && getMissionById(mission.id)) {
          updateMissionStatus(mission.id, nextStatus, receipt);
        }
        pendingCorrectionByChat.delete(incomingChatId);

        logAuditEvent(
          mission.id,
          'application_validated_telegram',
          `Validated "${mission.title}" (${profile.fullName}) via Telegram inline button -> ${receipt.mode} [${receipt.referenceId}].`
        );

        const confirmationText =
          receipt.mode === 'vps_worker'
            ? `Validated & dispatched (${receipt.referenceId})\nCandidate: ${profile.fullName}\nRole: ${mission.title}\n${receipt.message}`
            : `Validated (${receipt.referenceId})\nCandidate: ${profile.fullName}\nRole: ${mission.title}\nJob link: ${mission.jobUrl}\n\nReady-to-paste intro pitch:\n\n${mission.latestRevision.introPitch}`;

        await answerTelegramCallback(
          cb.id,
          `Validated (${receipt.referenceId})`,
          incomingChatId,
          confirmationText
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Dispatch error';
        await answerTelegramCallback(cb.id, `Error: ${msg.slice(0, 140)}`);
      }
      return { handled: true };
    }

    if (data.startsWith('correct:')) {
      const missionId = data.slice('correct:'.length).trim();
      const { mission } = resolveMissionAndProfile(missionId);
      if (!mission || !mission.latestRevision) {
        await answerTelegramCallback(cb.id, 'Mission or tailored CV not found.');
        return { handled: true };
      }

      pendingCorrectionByChat.set(incomingChatId, mission.id);
      await answerTelegramCallback(
        cb.id,
        'Reply with your CV corrections',
        incomingChatId,
        `Corrections requested for "${mission.title}" (CV v${mission.latestRevision.version}).\n\nReply directly to this chat with what you want changed (for example: "Emphasize Terraform & Iceberg, adjust TJM to 700 €/j, write pitch in English"). I will regenerate the PDF and send it right back.`
      );
      return { handled: true };
    }

    return { handled: false };
  }

  // 2. Handle free-text replies in Telegram for pending CV corrections
  if (update.message?.text) {
    const incomingChatId = String(update.message.chat?.id ?? '');
    if (incomingChatId !== expectedChatId) {
      return { handled: false, unauthorized: true };
    }

    const text = update.message.text.trim();
    if (!text) return { handled: false };

    if (text === '/cancel') {
      if (pendingCorrectionByChat.delete(incomingChatId)) {
        await sendTelegramTextMessage(incomingChatId, 'Cancelled pending CV correction.');
      }
      return { handled: true };
    }

    const pendingMissionId = pendingCorrectionByChat.get(incomingChatId);
    if (!pendingMissionId) {
      if (text === '/start' || text === '/status') {
        await sendTelegramTextMessage(
          incomingChatId,
          `MissionDesk Telegram bot is connected.\nOpen web workspace: ${appBaseUrl}\nWhen a tailored CV arrives here, tap "Validate before applying" or "Request corrections".`
        );
        return { handled: true };
      }
      return { handled: false };
    }

    const { mission, profile, fromLiveCache } = resolveMissionAndProfile(pendingMissionId);
    if (!mission || !mission.latestRevision) {
      pendingCorrectionByChat.delete(incomingChatId);
      await sendTelegramTextMessage(incomingChatId, 'That mission is no longer available.');
      return { handled: true };
    }

    pendingCorrectionByChat.delete(incomingChatId);
    await sendTelegramTextMessage(
      incomingChatId,
      `Applying your corrections to "${mission.title}" for ${profile.fullName} and generating CV v${mission.latestRevision.version + 1}…`
    );

    try {
      const revised = await reviseCvForMission(mission, profile, mission.latestRevision, text);
      const nextVersion = mission.latestRevision.version + 1;
      const nowIso = new Date().toISOString();
      const newRevision: CvRevision = {
        id: `rev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        missionId: mission.id,
        version: nextVersion,
        userFeedback: text,
        tailoredCv: revised.tailoredCv,
        diffHighlights: revised.diffHighlights,
        introPitch: revised.introPitch,
        createdAt: nowIso,
      };
      const nextRevisions = [...(Array.isArray(mission.revisions) ? mission.revisions : []), newRevision].slice(-20);

      let updatedMission: Mission = {
        ...mission,
        status: 'awaiting_validation',
        latestRevision: newRevision,
        revisions: nextRevisions,
        updatedAt: nowIso,
      };

      const receipt = await sendTelegramValidationAlert(
        updatedMission,
        newRevision,
        profile,
        appBaseUrl
      );

      updatedMission = {
        ...updatedMission,
        telegramSentAt: receipt.sentAt,
        lastTelegramReceipt: receipt,
      };

      liveMissionContext.set(mission.id, { mission: updatedMission, profile });
      queuePendingUpdate({
        missionId: mission.id,
        updatedAt: nowIso,
        status: 'awaiting_validation',
        latestRevision: newRevision,
        revisions: nextRevisions,
        telegramSentAt: receipt.sentAt,
        lastTelegramReceipt: receipt,
      });

      if (!fromLiveCache && getMissionById(mission.id)) {
        updateMissionStatus(mission.id, 'revision_requested');
        saveRevision(mission.id, {
          userFeedback: text,
          ...revised,
        });
        recordTelegramReceipt(mission.id, receipt);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Revision failed.';
      await sendTelegramTextMessage(
        incomingChatId,
        `Could not regenerate CV: ${msg}. You can also edit it in MissionDesk web app.`
      );
    }

    return { handled: true };
  }

  return { handled: false };
}

export async function startTelegramBotListener(appBaseUrl: string): Promise<void> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
  if (!botToken || !chatId || pollingStarted) return;

  const envMode = (process.env.VPS_ENVIRONMENT || 'bootstrap').toLowerCase();

  // In production VPS mode with a public HTTPS domain + webhook secret, register webhook
  if (
    envMode === 'production' &&
    process.env.TELEGRAM_WEBHOOK_SECRET &&
    appBaseUrl.startsWith('https://')
  ) {
    try {
      await fetch(`https://api.telegram.org/bot${encodeURIComponent(botToken)}/setWebhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: `${appBaseUrl.replace(/\/$/, '')}/api/telegram/webhook`,
          secret_token: process.env.TELEGRAM_WEBHOOK_SECRET,
          allowed_updates: ['message', 'callback_query'],
        }),
      });
      console.log('Telegram bot running in Production webhook mode.');
    } catch (err) {
      console.error('Telegram setWebhook failed:', err instanceof Error ? err.message : err);
    }
    return;
  }

  // In bootstrap / staging mode, use outbound long-polling (works behind dev auth proxies/NAT)
  pollingStarted = true;
  try {
    await fetch(`https://api.telegram.org/bot${encodeURIComponent(botToken)}/deleteWebhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ drop_pending_updates: false }),
    });
  } catch {
    // Continue to polling loop even if deleteWebhook had a transient network error
  }

  console.log('Telegram bot interactive listener active (polling mode).');

  const pollOnce = async () => {
    try {
      const url = `https://api.telegram.org/bot${encodeURIComponent(botToken)}/getUpdates?timeout=25&offset=${lastUpdateOffset}&allowed_updates=${encodeURIComponent(JSON.stringify(['message', 'callback_query']))}`;
      const res = await fetch(url);
      if (res.ok) {
        const json = (await res.json()) as { ok?: boolean; result?: TelegramUpdate[] };
        if (json.ok && Array.isArray(json.result)) {
          for (const upd of json.result) {
            if (typeof upd.update_id === 'number') {
              lastUpdateOffset = Math.max(lastUpdateOffset, upd.update_id + 1);
            }
            await processTelegramUpdate(upd, appBaseUrl);
          }
        }
      } else {
        await new Promise((r) => setTimeout(r, 4000));
      }
    } catch {
      await new Promise((r) => setTimeout(r, 4000));
    }
    setTimeout(() => void pollOnce(), 250);
  };

  void pollOnce();
}
