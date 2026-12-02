import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import {
  createMission,
  deleteMission,
  getMasterProfile,
  getMissionById,
  listAuditEvents,
  listMissions,
  logAuditEvent,
  recordTelegramReceipt,
  saveMasterProfile,
  saveRevision,
  updateMissionStatus,
} from './server/db.ts';
import {
  discoverCollectiveMissions,
  extractMasterProfileFromCv,
  importMissionFromUrlOrBrief,
  reviseCvForMission,
  tailorCvForMission,
} from './server/geminiAgents.ts';
import {
  dispatchToVpsWorker,
  getIntegrationStatus,
  sendTelegramValidationAlert,
  verifyTelegramWebhookSecret,
} from './server/integrations.ts';
import { processTelegramUpdate, startTelegramBotListener } from './server/telegramBot.ts';
import { sanitizeHttpUrl } from './server/security.ts';
import type { MasterProfile } from './src/shared/types.ts';

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '8mb' }));

  // Health & integration configuration status (booleans only, never secrets)
  app.get('/api/status', (req, res) => {
    const protocol = req.protocol || 'http';
    const host = req.get('host') || `localhost:${PORT}`;
    const origin = `${protocol}://${host}`;
    res.json({
      ok: true,
      integrations: getIntegrationStatus(origin),
    });
  });

  // Master profile CRUD
  app.get('/api/profile', (_req, res) => {
    res.json(getMasterProfile());
  });

  app.put('/api/profile', (req, res) => {
    const body = req.body as Partial<MasterProfile>;
    if (!body || typeof body.fullName !== 'string' || !body.fullName.trim()) {
      res.status(400).json({ error: 'Full name is required.' });
      return;
    }
    const existing = getMasterProfile();
    const linkedinSafe = body.linkedinUrl ? sanitizeHttpUrl(body.linkedinUrl) ?? '' : existing.linkedinUrl;
    const merged: MasterProfile = {
      ...existing,
      ...body,
      fullName: body.fullName.trim(),
      targetTjm: Number(body.targetTjm) || existing.targetTjm,
      minTjm: Number(body.minTjm) || existing.minTjm,
      linkedinUrl: linkedinSafe,
      preferredRoles: Array.isArray(body.preferredRoles) ? body.preferredRoles : existing.preferredRoles,
      skillGroups: Array.isArray(body.skillGroups) ? body.skillGroups : existing.skillGroups,
      experiences: Array.isArray(body.experiences) ? body.experiences : existing.experiences,
      certifications: Array.isArray(body.certifications) ? body.certifications : existing.certifications,
    };
    const saved = saveMasterProfile(merged);
    res.json(saved);
  });

  // Pre-fill Master Profile from an existing CV (PDF or plain text/Markdown)
  app.post('/api/profile/import-cv', async (req, res) => {
    try {
      const fileBase64 = typeof req.body?.fileBase64 === 'string' ? req.body.fileBase64.trim() : '';
      const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType.trim() : '';
      const rawText = typeof req.body?.rawText === 'string' ? req.body.rawText.trim() : '';

      if (!fileBase64 && !rawText) {
        res.status(400).json({ error: 'Upload a PDF/text CV file or paste your CV text.' });
        return;
      }

      const allowedMimes = new Set(['application/pdf', 'text/plain', 'text/markdown']);
      if (fileBase64) {
        if (!allowedMimes.has(mimeType)) {
          res.status(400).json({ error: 'Only PDF, TXT, or Markdown (.md) CV files are supported.' });
          return;
        }
        const approxBytes = Math.floor((fileBase64.length * 3) / 4);
        if (approxBytes > 5 * 1024 * 1024) {
          res.status(400).json({ error: 'CV file must be 5 MB or smaller.' });
          return;
        }
      } else if (rawText.length > 80_000) {
        res.status(400).json({ error: 'Pasted CV text is too long (max 80,000 characters).' });
        return;
      }

      const existing = getMasterProfile();
      const extracted = await extractMasterProfileFromCv(
        {
          fileBase64: fileBase64 || undefined,
          mimeType: mimeType || undefined,
          rawText: rawText || undefined,
        },
        existing
      );

      res.json({ profile: extracted });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to parse CV.';
      res.status(502).json({ error: message });
    }
  });

  // Mission list & detail
  app.get('/api/missions', (_req, res) => {
    res.json({
      missions: listMissions(),
      auditEvents: listAuditEvents(25),
    });
  });

  app.get('/api/missions/:id', (req, res) => {
    const mission = getMissionById(req.params.id);
    if (!mission) {
      res.status(404).json({ error: 'Mission not found.' });
      return;
    }
    res.json(mission);
  });

  app.delete('/api/missions/:id', (req, res) => {
    const deleted = deleteMission(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: 'Mission not found.' });
      return;
    }
    res.json({ ok: true });
  });

  // Live Collective.work grounded discovery
  app.post('/api/missions/discover', async (req, res) => {
    try {
      const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
      const profile = getMasterProfile();
      const { missions: drafts, sources } = await discoverCollectiveMissions(query, profile);
      const created = drafts.map((draft) =>
        createMission({
          ...draft,
          source: 'collective_search',
        })
      );
      res.json({
        created,
        sources,
        missions: listMissions(),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Mission discovery failed.';
      res.status(502).json({ error: message });
    }
  });

  // Import specific Collective.work URL or pasted brief
  app.post('/api/missions/import', async (req, res) => {
    try {
      const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      const brief = typeof req.body?.brief === 'string' ? req.body.brief.trim() : '';

      if (!rawUrl && !brief) {
        res.status(400).json({ error: 'Enter a Collective.work mission URL or paste the mission brief.' });
        return;
      }
      if (rawUrl && !sanitizeHttpUrl(rawUrl)) {
        res.status(400).json({ error: 'URL must start with https:// or http://.' });
        return;
      }

      const profile = getMasterProfile();
      const draft = await importMissionFromUrlOrBrief({ url: rawUrl || undefined, brief: brief || undefined }, profile);
      const mission = createMission({
        ...draft,
        source: 'url_import',
      });

      res.json({
        mission,
        missions: listMissions(),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to import mission.';
      res.status(502).json({ error: message });
    }
  });

  // Tailor CV + Diff Highlights + Intro Pitch
  app.post('/api/missions/:id/tailor', async (req, res) => {
    try {
      const mission = getMissionById(req.params.id);
      if (!mission) {
        res.status(404).json({ error: 'Mission not found.' });
        return;
      }
      const profile = getMasterProfile();
      const tailored = await tailorCvForMission(mission, profile);
      const updated = saveRevision(mission.id, {
        userFeedback: null,
        ...tailored,
      });
      res.json(updated);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'CV tailoring failed.';
      res.status(502).json({ error: message });
    }
  });

  // Request Corrections Loop (AI revises CV + Diff + Pitch)
  app.post('/api/missions/:id/revise', async (req, res) => {
    try {
      const mission = getMissionById(req.params.id);
      if (!mission) {
        res.status(404).json({ error: 'Mission not found.' });
        return;
      }
      if (!mission.latestRevision) {
        res.status(400).json({ error: 'Generate an initial tailored CV before requesting corrections.' });
        return;
      }
      const feedback = typeof req.body?.feedback === 'string' ? req.body.feedback.trim() : '';
      if (!feedback || feedback.length < 3) {
        res.status(400).json({ error: 'Please describe the corrections you want applied to the CV.' });
        return;
      }

      updateMissionStatus(mission.id, 'revision_requested');
      const profile = getMasterProfile();
      const revised = await reviseCvForMission(mission, profile, mission.latestRevision, feedback);
      const updated = saveRevision(mission.id, {
        userFeedback: feedback,
        ...revised,
      });
      res.json(updated);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'CV revision failed.';
      res.status(502).json({ error: message });
    }
  });

  // Send Telegram Validation Alert (or generate live mobile preview payload)
  app.post('/api/missions/:id/telegram-alert', async (req, res) => {
    try {
      const mission = getMissionById(req.params.id);
      if (!mission) {
        res.status(404).json({ error: 'Mission not found.' });
        return;
      }
      if (!mission.latestRevision) {
        res.status(400).json({ error: 'Tailor a CV first so the Telegram alert includes the proposed CV.' });
        return;
      }
      const protocol = req.protocol || 'http';
      const host = req.get('host') || `localhost:${PORT}`;
      const appBaseUrl = process.env.APP_URL || `${protocol}://${host}`;
      const profile = getMasterProfile();
      const receipt = await sendTelegramValidationAlert(
        mission,
        mission.latestRevision,
        profile,
        appBaseUrl
      );
      const updated = recordTelegramReceipt(mission.id, receipt);
      res.json({ mission: updated, receipt });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Telegram alert dispatch failed.';
      res.status(502).json({ error: message });
    }
  });

  // Production Telegram Bot Webhook for one-tap "Validate before applying" & "Request corrections"
  app.post('/api/telegram/webhook', async (req, res) => {
    const secretHeader = req.header('X-Telegram-Bot-Api-Secret-Token');
    if (!verifyTelegramWebhookSecret(secretHeader)) {
      res.status(401).json({ error: 'Unauthorized Telegram webhook request.' });
      return;
    }

    const protocol = req.protocol || 'http';
    const host = req.get('host') || `localhost:${PORT}`;
    const appBaseUrl = process.env.APP_URL || `${protocol}://${host}`;
    const outcome = await processTelegramUpdate(req.body ?? {}, appBaseUrl);
    if (outcome.unauthorized) {
      res.status(403).json({ error: 'Unauthorized Telegram chat.' });
      return;
    }

    res.json({ ok: true });
  });

  // Validate Before Applying -> Dispatch to VPS Worker or Bootstrap Handoff
  app.post('/api/missions/:id/validate', async (req, res) => {
    try {
      const mission = getMissionById(req.params.id);
      if (!mission) {
        res.status(404).json({ error: 'Mission not found.' });
        return;
      }
      if (!mission.latestRevision) {
        res.status(400).json({ error: 'Cannot validate before a tailored CV has been prepared.' });
        return;
      }
      const profile = getMasterProfile();
      const receipt = await dispatchToVpsWorker(mission, mission.latestRevision, profile);
      const nextStatus = receipt.mode === 'vps_worker' && receipt.workerStatus === 'queued'
        ? 'validated_applying'
        : 'applied';
      const updated = updateMissionStatus(mission.id, nextStatus, receipt);
      logAuditEvent(
        mission.id,
        'application_validated',
        `Validated "${mission.title}" (CV v${mission.latestRevision.version}) -> ${receipt.mode} [${receipt.referenceId}].`
      );
      res.json({ mission: updated, receipt });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Validation dispatch failed.';
      res.status(502).json({ error: message });
    }
  });

  // Skip / archive a mission
  app.post('/api/missions/:id/skip', (req, res) => {
    const mission = getMissionById(req.params.id);
    if (!mission) {
      res.status(404).json({ error: 'Mission not found.' });
      return;
    }
    const updated = updateMissionStatus(mission.id, 'skipped');
    logAuditEvent(mission.id, 'mission_skipped', `Marked "${mission.title}" as skipped.`);
    res.json(updated);
  });

  // Never let unmatched /api/* routes fall through to SPA HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Mount Vite middleware in dev or serve built dist/ in production
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Production build not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MissionDesk server listening on http://0.0.0.0:${PORT}`);
    const baseUrl = (process.env.APP_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
    void startTelegramBotListener(baseUrl);
  });
}

startServer().catch((err) => {
  console.error('Failed to start MissionDesk server:', err);
  process.exit(1);
});
