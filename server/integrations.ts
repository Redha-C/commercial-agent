import crypto from 'node:crypto';
import type {
  CvRevision,
  DispatchReceipt,
  IntegrationStatus,
  MasterProfile,
  Mission,
  WhatsAppReceipt,
} from '../src/shared/types.ts';
import { assertPublicHttpsUrl, signWorkerPayload } from './security.ts';

export function getIntegrationStatus(requestOrigin?: string): IntegrationStatus {
  const hasMetaWhatsApp = Boolean(
    process.env.WHATSAPP_ACCESS_TOKEN &&
      process.env.WHATSAPP_PHONE_NUMBER_ID &&
      process.env.WHATSAPP_RECIPIENT_NUMBER
  );
  const hasCustomWebhook = Boolean(process.env.WHATSAPP_WEBHOOK_URL);

  const whatsappMode: IntegrationStatus['whatsappMode'] = hasMetaWhatsApp
    ? 'meta_cloud_api'
    : hasCustomWebhook
      ? 'custom_webhook'
      : 'preview_only';

  const rawEnv = (process.env.VPS_ENVIRONMENT || 'bootstrap').toLowerCase();
  const vpsEnvironment: IntegrationStatus['vpsEnvironment'] =
    rawEnv === 'production' ? 'production' : rawEnv === 'staging' ? 'staging' : 'bootstrap';

  return {
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    whatsappMode,
    vpsWorkerConfigured: Boolean(process.env.VPS_WORKER_URL),
    vpsEnvironment,
    appBaseUrl: (process.env.APP_URL || requestOrigin || 'http://localhost:3000').replace(/\/$/, ''),
  };
}

export async function sendWhatsAppValidationAlert(
  mission: Mission,
  revision: CvRevision,
  appBaseUrl: string
): Promise<WhatsAppReceipt> {
  const sentAt = new Date().toISOString();
  const cleanBase = appBaseUrl.replace(/\/$/, '');
  const reviewUrl = `${cleanBase}/?view=mobile&mission=${encodeURIComponent(mission.id)}`;

  const formattedMessage = [
    `MissionDesk Validation Request (${mission.fitScore}% Fit)`,
    `Role: ${mission.title}`,
    `Terms: ${mission.tjm} · ${mission.location} (${mission.remotePolicy})`,
    `Collective.work: ${mission.jobUrl}`,
    `Proposed CV: v${revision.version} (${revision.diffHighlights.length} tailored edits)`,
    `Review CV & tap "Validate before applying": ${reviewUrl}`,
  ].join('\n');

  const metaToken = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const recipient = process.env.WHATSAPP_RECIPIENT_NUMBER;

  if (metaToken && phoneNumberId && recipient) {
    const endpoint = `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${metaToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: recipient.replace(/[^\d+]/g, ''),
        type: 'text',
        text: {
          preview_url: true,
          body: formattedMessage,
        },
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Meta WhatsApp Cloud API rejected the request (${response.status}): ${errorText.slice(0, 200)}`);
    }

    return {
      deliveryMode: 'meta_cloud_api',
      sentAt,
      reviewUrl,
      formattedMessage,
      statusMessage: 'Dispatched live alert via Meta WhatsApp Cloud API.',
    };
  }

  const webhookUrl = process.env.WHATSAPP_WEBHOOK_URL;
  if (webhookUrl) {
    const safeDestination = await assertPublicHttpsUrl(webhookUrl);
    const response = await fetch(safeDestination.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        event: 'mission.validation_requested',
        missionId: mission.id,
        title: mission.title,
        jobUrl: mission.jobUrl,
        tjm: mission.tjm,
        fitScore: mission.fitScore,
        cvVersion: revision.version,
        reviewUrl,
        message: formattedMessage,
        sentAt,
      }),
    });

    if (!response.ok) {
      throw new Error(`WhatsApp webhook relay responded with status ${response.status}.`);
    }

    return {
      deliveryMode: 'custom_webhook',
      sentAt,
      reviewUrl,
      formattedMessage,
      statusMessage: 'Delivered validation alert to configured WhatsApp HTTPS webhook.',
    };
  }

  return {
    deliveryMode: 'preview_only',
    sentAt,
    reviewUrl,
    formattedMessage,
    statusMessage:
      'Generated mobile approval link & WhatsApp payload preview. Set WHATSAPP_ACCESS_TOKEN or WHATSAPP_WEBHOOK_URL in Secrets to deliver live phone messages.',
  };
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
