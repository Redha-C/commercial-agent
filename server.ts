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
import {
  acknowledgePendingTelegramUpdates,
  listPendingTelegramUpdates,
  processTelegramUpdate,
  registerLiveMissionContext,
  startTelegramBotListener,
} from './server/telegramBot.ts';
import { sanitizeHttpUrl } from './server/security.ts';
import type { CvRevision, MasterProfile, Mission, MissionStatus } from './src/shared/types.ts';

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

function extractProfileFromBody(raw: unknown): MasterProfile | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<MasterProfile>;
  if (typeof candidate.fullName !== 'string' || !candidate.fullName.trim()) return null;
  return {
    fullName: candidate.fullName.trim(),
    title: typeof candidate.title === 'string' ? candidate.title : '',
    email: typeof candidate.email === 'string' ? candidate.email : '',
    phone: typeof candidate.phone === 'string' ? candidate.phone : '',
    location: typeof candidate.location === 'string' ? candidate.location : '',
    remotePreference: typeof candidate.remotePreference === 'string' ? candidate.remotePreference : '',
    targetTjm: Number(candidate.targetTjm) || 680,
    minTjm: Number(candidate.minTjm) || 620,
    availability: typeof candidate.availability === 'string' ? candidate.availability : '',
    languages: typeof candidate.languages === 'string' ? candidate.languages : '',
    linkedinUrl: candidate.linkedinUrl ? sanitizeHttpUrl(candidate.linkedinUrl) ?? '' : '',
    summary: typeof candidate.summary === 'string' ? candidate.summary : '',
    preferredRoles: Array.isArray(candidate.preferredRoles) ? candidate.preferredRoles : [],
    skillGroups: Array.isArray(candidate.skillGroups) ? candidate.skillGroups : [],
    experiences: Array.isArray(candidate.experiences) ? candidate.experiences : [],
    certifications: Array.isArray(candidate.certifications) ? candidate.certifications : [],
    education: typeof candidate.education === 'string' ? candidate.education : '',
  };
}

function extractMissionFromBody(raw: unknown, fallbackId: string): Mission | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<Mission>;
  if (typeof candidate.title !== 'string' || !candidate.title.trim()) return null;
  const revisions = Array.isArray(candidate.revisions) ? candidate.revisions : [];
  return {
    id: typeof candidate.id === 'string' && candidate.id ? candidate.id : fallbackId,
    title: candidate.title,
    companyOrPartner: typeof candidate.companyOrPartner === 'string' ? candidate.companyOrPartner : 'Collective.work',
    jobUrl: typeof candidate.jobUrl === 'string' ? candidate.jobUrl : 'https://www.collective.work/en/jobs',
    tjm: typeof candidate.tjm === 'string' ? candidate.tjm : 'TJM to confirm',
    location: typeof candidate.location === 'string' ? candidate.location : 'France / Remote',
    remotePolicy: typeof candidate.remotePolicy === 'string' ? candidate.remotePolicy : 'Remote / Hybrid',
    stack: Array.isArray(candidate.stack) ? candidate.stack : [],
    rawDescription: typeof candidate.rawDescription === 'string' ? candidate.rawDescription : '',
    fitScore: typeof candidate.fitScore === 'number' ? candidate.fitScore : 80,
    fitSummary: typeof candidate.fitSummary === 'string' ? candidate.fitSummary : '',
    status: (candidate.status as MissionStatus) || 'discovered',
    source: (candidate.source as Mission['source']) || 'seeded',
    telegramSentAt: typeof candidate.telegramSentAt === 'string' ? candidate.telegramSentAt : null,
    lastTelegramReceipt: candidate.lastTelegramReceipt ?? null,
    vpsDispatchReceipt: candidate.vpsDispatchReceipt ?? null,
    createdAt: typeof candidate.createdAt === 'string' ? candidate.createdAt : new Date().toISOString(),
    updatedAt: typeof candidate.updatedAt === 'string' ? candidate.updatedAt : new Date().toISOString(),
    latestRevision: candidate.latestRevision ?? revisions[revisions.length - 1] ?? null,
    revisions,
  };
}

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

  // Master profile CRUD (fallback for non-Firestore consumers; Firestore is primary source of truth)
  app.get('/api/profile', (_req, res) => {
    res.json(getMasterProfile());
  });

  app.put('/api/profile', (req, res) => {
    const parsed = extractProfileFromBody(req.body);
    if (!parsed) {
      res.status(400).json({ error: 'Full name is required.' });
      return;
    }
    const saved = saveMasterProfile(parsed);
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

      const existing = extractProfileFromBody(req.body?.profile) ?? getMasterProfile();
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

  // Pending Telegram bot updates queue so Firestore stays synced with Telegram phone taps
  app.get('/api/telegram/pending-updates', (_req, res) => {
    res.json({ updates: listPendingTelegramUpdates() });
  });

  app.post('/api/telegram/pending-updates/ack', (req, res) => {
    const ids = Array.isArray(req.body?.missionIds)
      ? req.body.missionIds.filter((id: unknown): id is string => typeof id === 'string')
      : [];
    acknowledgePendingTelegramUpdates(ids);
    res.json({ ok: true });
  });

  // Mission list & detail (legacy fallback)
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

  // Live Collective.work grounded discovery (stateless when profile is provided)
  app.post('/api/missions/discover', async (req, res) => {
    try {
      const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
      const clientProfile = extractProfileFromBody(req.body?.profile);
      const profile = clientProfile ?? getMasterProfile();
      const { missions: drafts, sources } = await discoverCollectiveMissions(query, profile);

      if (clientProfile) {
        res.json({ drafts, sources });
        return;
      }

      const created = drafts.map((draft) =>
        createMission({
          ...draft,
          source: 'collective_search',
        })
      );
      res.json({
        created,
        drafts,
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

      const clientProfile = extractProfileFromBody(req.body?.profile);
      const profile = clientProfile ?? getMasterProfile();
      const draft = await importMissionFromUrlOrBrief(
        { url: rawUrl || undefined, brief: brief || undefined },
        profile
      );

      if (clientProfile) {
        res.json({ draft });
        return;
      }

      const mission = createMission({
        ...draft,
        source: 'url_import',
      });

      res.json({
        draft,
        mission,
        missions: listMissions(),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to import mission.';
      res.status(502).json({ error: message });
    }
  });

  // Tailor CV + Diff Highlights + Intro Pitch using the live Firestore profile & mission
  app.post('/api/missions/:id/tailor', async (req, res) => {
    try {
      const clientMission = extractMissionFromBody(req.body?.mission, req.params.id);
      const clientProfile = extractProfileFromBody(req.body?.profile);
      const mission = clientMission ?? getMissionById(req.params.id);
      if (!mission) {
        res.status(404).json({ error: 'Mission not found.' });
        return;
      }
      const profile = clientProfile ?? getMasterProfile();
      const tailored = await tailorCvForMission(mission, profile);

      if (clientMission && clientProfile) {
        const nextVersion = (mission.latestRevision?.version ?? 0) + 1;
        const nowIso = new Date().toISOString();
        const revision: CvRevision = {
          id: `rev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          missionId: mission.id,
          version: nextVersion,
          userFeedback: null,
          tailoredCv: tailored.tailoredCv,
          diffHighlights: tailored.diffHighlights,
          introPitch: tailored.introPitch,
          createdAt: nowIso,
        };
        const updatedMission: Mission = {
          ...mission,
          status: 'awaiting_validation',
          latestRevision: revision,
          revisions: [...mission.revisions, revision].slice(-20),
          updatedAt: nowIso,
        };
        registerLiveMissionContext(updatedMission, profile);
        res.json({ mission: updatedMission, revision });
        return;
      }

      const updated = saveRevision(mission.id, {
        userFeedback: null,
        ...tailored,
      });
      registerLiveMissionContext(updated, profile);
      res.json({ mission: updated, revision: updated.latestRevision });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'CV tailoring failed.';
      res.status(502).json({ error: message });
    }
  });

  // Request Corrections Loop (AI revises CV + Diff + Pitch)
  app.post('/api/missions/:id/revise', async (req, res) => {
    try {
      const clientMission = extractMissionFromBody(req.body?.mission, req.params.id);
      const clientProfile = extractProfileFromBody(req.body?.profile);
      const mission = clientMission ?? getMissionById(req.params.id);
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

      const profile = clientProfile ?? getMasterProfile();
      const revised = await reviseCvForMission(mission, profile, mission.latestRevision, feedback);

      if (clientMission && clientProfile) {
        const nextVersion = mission.latestRevision.version + 1;
        const nowIso = new Date().toISOString();
        const revision: CvRevision = {
          id: `rev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          missionId: mission.id,
          version: nextVersion,
          userFeedback: feedback,
          tailoredCv: revised.tailoredCv,
          diffHighlights: revised.diffHighlights,
          introPitch: revised.introPitch,
          createdAt: nowIso,
        };
        const updatedMission: Mission = {
          ...mission,
          status: 'awaiting_validation',
          latestRevision: revision,
          revisions: [...mission.revisions, revision].slice(-20),
          updatedAt: nowIso,
        };
        registerLiveMissionContext(updatedMission, profile);
        res.json({ mission: updatedMission, revision });
        return;
      }

      updateMissionStatus(mission.id, 'revision_requested');
      const updated = saveRevision(mission.id, {
        userFeedback: feedback,
        ...revised,
      });
      registerLiveMissionContext(updated, profile);
      res.json({ mission: updated, revision: updated.latestRevision });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'CV revision failed.';
      res.status(502).json({ error: message });
    }
  });

  // Send Telegram Validation Alert with the user's live Firestore profile & tailored PDF CV
  app.post('/api/missions/:id/telegram-alert', async (req, res) => {
    try {
      const clientMission = extractMissionFromBody(req.body?.mission, req.params.id);
      const clientProfile = extractProfileFromBody(req.body?.profile);
      const mission = clientMission ?? getMissionById(req.params.id);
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
      const profile = clientProfile ?? getMasterProfile();

      // Cache authoritative live profile + mission so Telegram inline buttons use the exact same user profile
      registerLiveMissionContext(mission, profile);

      const receipt = await sendTelegramValidationAlert(
        mission,
        mission.latestRevision,
        profile,
        appBaseUrl
      );

      if (clientMission && clientProfile) {
        const updatedMission: Mission = {
          ...mission,
          telegramSentAt: receipt.sentAt,
          lastTelegramReceipt: receipt,
          updatedAt: new Date().toISOString(),
        };
        registerLiveMissionContext(updatedMission, profile);
        res.json({ mission: updatedMission, receipt });
        return;
      }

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
      const clientMission = extractMissionFromBody(req.body?.mission, req.params.id);
      const clientProfile = extractProfileFromBody(req.body?.profile);
      const mission = clientMission ?? getMissionById(req.params.id);
      if (!mission) {
        res.status(404).json({ error: 'Mission not found.' });
        return;
      }
      if (!mission.latestRevision) {
        res.status(400).json({ error: 'Cannot validate before a tailored CV has been prepared.' });
        return;
      }
      const profile = clientProfile ?? getMasterProfile();
      const receipt = await dispatchToVpsWorker(mission, mission.latestRevision, profile);
      const nextStatus: MissionStatus =
        receipt.mode === 'vps_worker' && receipt.workerStatus === 'queued'
          ? 'validated_applying'
          : 'applied';

      if (clientMission && clientProfile) {
        const updatedMission: Mission = {
          ...mission,
          status: nextStatus,
          vpsDispatchReceipt: receipt,
          updatedAt: new Date().toISOString(),
        };
        registerLiveMissionContext(updatedMission, profile);
        res.json({ mission: updatedMission, receipt, nextStatus });
        return;
      }

      const updated = updateMissionStatus(mission.id, nextStatus, receipt);
      logAuditEvent(
        mission.id,
        'application_validated',
        `Validated "${mission.title}" (CV v${mission.latestRevision.version}) -> ${receipt.mode} [${receipt.referenceId}].`
      );
      res.json({ mission: updated, receipt, nextStatus });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Validation dispatch failed.';
      res.status(502).json({ error: message });
    }
  });

  // Skip / archive a mission (legacy fallback)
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
