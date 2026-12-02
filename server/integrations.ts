import crypto from 'node:crypto';
import { buildCvFilename, buildTailoredCvPdfDoc } from '../src/shared/cvPdf.ts';
import type {
  CvRevision,
  DispatchReceipt,
  IntegrationStatus,
  MasterProfile,
  Mission,
  TelegramReceipt,
} from '../src/shared/types.ts';
import { assertPublicHttpsUrl, sanitizeHttpUrl, signWorkerPayload } from './security.ts';

export function getIntegrationStatus(requestOrigin?: string): IntegrationStatus {
  const hasTelegramBot = Boolean(
    process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID
  );

  const rawEnv = (process.env.VPS_ENVIRONMENT || 'bootstrap').toLowerCase();
  const vpsEnvironment: IntegrationStatus['vpsEnvironment'] =
    rawEnv === 'production' ? 'production' : rawEnv === 'staging' ? 'staging' : 'bootstrap';

  return {
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    telegramMode: hasTelegramBot ? 'telegram_bot' : 'preview_only',
    telegramWebhookEnabled: Boolean(hasTelegramBot && process.env.TELEGRAM_WEBHOOK_SECRET),
    vpsWorkerConfigured: Boolean(process.env.VPS_WORKER_URL),
    vpsEnvironment,
    appBaseUrl: (process.env.APP_URL || requestOrigin || 'http://localhost:3000').replace(/\/$/, ''),
  };
}

export function verifyTelegramWebhookSecret(headerToken: string | undefined): boolean {
  const configured = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!configured || !headerToken) return false;
  const expectedBuf = Buffer.from(configured);
  const actualBuf = Buffer.from(headerToken);
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export async function sendTelegramValidationAlert(
  mission: Mission,
  revision: CvRevision,
  profile: MasterProfile,
  appBaseUrl: string
): Promise<TelegramReceipt> {
  const sentAt = new Date().toISOString();
  const cleanBase = appBaseUrl.replace(/\/$/, '');
  const reviewUrl = `${cleanBase}/?view=mobile&mission=${encodeURIComponent(mission.id)}`;
  const safeJobUrl = sanitizeHttpUrl(mission.jobUrl) ?? 'https://www.collective.work/en/jobs';

  const topDiffs = revision.diffHighlights
    .slice(0, 2)
    .map((d) => `• ${d.section}: ${d.changeType}`)
    .join('\n');

  const formattedMessage = [
    `MissionDesk (${mission.fitScore}% Fit) — CV v${revision.version}`,
    `${mission.title}`,
    `${mission.tjm} · ${mission.location} (${mission.remotePolicy})`,
    `Job link: ${safeJobUrl}`,
    topDiffs ? `\nKey CV edits:\n${topDiffs}` : '',
    `\nTap "Validate before applying" below to apply, or "Request corrections" to revise CV v${revision.version}.`,
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, 1000);

  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.TELEGRAM_CHAT_ID?.trim();

  if (botToken && chatId) {
    // Build the actual proposed ATS PDF CV so it arrives directly inside Telegram
    const pdfDoc = buildTailoredCvPdfDoc(profile, revision.tailoredCv);
    const pdfArrayBuffer = pdfDoc.output('arraybuffer');
    const pdfFilename = buildCvFilename(profile, mission, revision.version);

    const urlRow: Array<{ text: string; url: string }> = [];
    if (safeJobUrl.startsWith('https://')) {
      urlRow.push({ text: 'Open Collective.work', url: safeJobUrl });
    }
    if (reviewUrl.startsWith('https://')) {
      urlRow.push({ text: 'Inspect Diffs in Web App', url: reviewUrl });
    }

    const inlineKeyboard: Array<Array<{ text: string; url?: string; callback_data?: string }>> = [
      [
        {
          text: 'Validate before applying',
          callback_data: `validate:${mission.id}`,
        },
        {
          text: 'Request corrections',
          callback_data: `correct:${mission.id}`,
        },
      ],
    ];
    if (urlRow.length > 0) {
      inlineKeyboard.push(urlRow);
    }

    const form = new FormData();
    form.append('chat_id', chatId);
    form.append('caption', formattedMessage);
    form.append('reply_markup', JSON.stringify({ inline_keyboard: inlineKeyboard }));
    form.append(
      'document',
      new Blob([pdfArrayBuffer], { type: 'application/pdf' }),
      pdfFilename
    );

    const endpoint = `https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendDocument`;
    const response = await fetch(endpoint, {
      method: 'POST',
      body: form,
    });

    const data = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      description?: string;
      result?: { message_id?: number };
    };

    if (!response.ok || !data.ok) {
      throw new Error(
        `Telegram Bot API rejected the document (${response.status}): ${data.description || 'Unknown error'}`
      );
    }

    return {
      deliveryMode: 'telegram_bot',
      sentAt,
      reviewUrl,
      formattedMessage,
      telegramMessageId: data.result?.message_id,
      statusMessage: `Delivered ${pdfFilename} to Telegram with "Validate before applying" and "Request corrections" buttons.`,
    };
  }

  return {
    deliveryMode: 'preview_only',
    sentAt,
    reviewUrl,
    formattedMessage,
    statusMessage:
      'Generated mobile approval link & Telegram message preview. Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in Secrets to send live Telegram messages.',
  };
}

export async function sendTelegramTextMessage(
  chatId: string | number,
  text: string
): Promise<void> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!botToken) return;

  await fetch(`https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text: text.slice(0, 4000),
      disable_web_page_preview: true,
    }),
  });
}

export async function answerTelegramCallback(
  callbackQueryId: string,
  text: string,
  chatId?: string | number,
  followUpMessage?: string
): Promise<void> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!botToken) return;

  await fetch(`https://api.telegram.org/bot${encodeURIComponent(botToken)}/answerCallbackQuery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      callback_query_id: callbackQueryId,
      text: text.slice(0, 190),
      show_alert: false,
    }),
  });

  if (chatId && followUpMessage) {
    await sendTelegramTextMessage(chatId, followUpMessage);
  }
}

export async function dispatchToVpsWorker(
  mission: Mission,
  revision: CvRevision,
  profile: MasterProfile
): Promise<DispatchReceipt> {
  const dispatchedAt = new Date().toISOString();
  const referenceId = `MD-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const workerUrl = process.env.VPS_WORKER_URL;
  const workerSecret = process.env.VPS_WORKER_SECRET || '';
  const rawEnv = (process.env.VPS_ENVIRONMENT || 'bootstrap').toLowerCase();
  const environment: DispatchReceipt['environment'] =
    rawEnv === 'production' ? 'production' : rawEnv === 'staging' ? 'staging' : 'bootstrap';

  if (workerUrl) {
    const safeWorkerUrl = await assertPublicHttpsUrl(workerUrl);
    const payloadObj = {
      referenceId,
      idempotencyKey: `${mission.id}-v${revision.version}`,
      environment: environment === 'bootstrap' ? 'staging' : environment,
      dryRun: environment !== 'production',
      mission: {
        id: mission.id,
        title: mission.title,
        jobUrl: mission.jobUrl,
        tjm: mission.tjm,
      },
      candidate: {
        fullName: profile.fullName,
        email: profile.email,
        phone: profile.phone,
        targetTjm: profile.targetTjm,
      },
      application: {
        cvVersion: revision.version,
        introPitch: revision.introPitch,
        tailoredCv: revision.tailoredCv,
      },
      dispatchedAt,
    };

    const bodyString = JSON.stringify(payloadObj);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-MissionDesk-Reference': referenceId,
    };
    if (workerSecret) {
      headers['X-MissionDesk-Signature'] = signWorkerPayload(bodyString, workerSecret);
    }

    const response = await fetch(safeWorkerUrl.toString(), {
      method: 'POST',
      headers,
      body: bodyString,
    });

    if (!response.ok) {
      const errBody = await response.text();
      throw new Error(`VPS Playwright worker failed (${response.status}): ${errBody.slice(0, 180)}`);
    }

    return {
      mode: 'vps_worker',
      environment: environment === 'bootstrap' ? 'staging' : environment,
      dispatchedAt,
      workerStatus: response.status === 202 ? 'queued' : 'accepted',
      referenceId,
      message:
        environment === 'production'
          ? 'Signed application dispatched to Production VPS Playwright worker for Collective.work submission.'
          : 'Signed application dispatched to Staging VPS Playwright worker (dry-run screenshot verification).',
    };
  }

  return {
    mode: 'bootstrap_handoff',
    environment: 'bootstrap',
    dispatchedAt,
    referenceId,
    message:
      'Validated in Bootstrap mode. Tailored PDF CV and intro pitch are locked and ready for immediate Collective.work submission—connect VPS_WORKER_URL from the VPS Kit tab for unattended Playwright auto-apply.',
  };
}
