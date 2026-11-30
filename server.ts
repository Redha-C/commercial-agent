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
  recordWhatsAppReceipt,
  saveMasterProfile,
  saveRevision,
  updateMissionStatus,
} from './server/db.ts';
import {
  discoverCollectiveMissions,
  importMissionFromUrlOrBrief,
  reviseCvForMission,
  tailorCvForMission,
} from './server/geminiAgents.ts';
import {
  dispatchToVpsWorker,
  getIntegrationStatus,
  sendWhatsAppValidationAlert,
} from './server/integrations.ts';
import { sanitizeHttpUrl } from './server/security.ts';
import type { MasterProfile } from './src/shared/types.ts';

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '2mb' }));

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

  // Send WhatsApp Validation Alert (or generate live mobile preview payload)
  app.post('/api/missions/:id/whatsapp-alert', async (req, res) => {
    try {
      const mission = getMissionById(req.params.id);
      if (!mission) {
        res.status(404).json({ error: 'Mission not found.' });
        return;
      }
      if (!mission.latestRevision) {
        res.status(400).json({ error: 'Tailor a CV first so the phone alert includes the proposed CV.' });
        return;
      }
      const protocol = req.protocol || 'http';
      const host = req.get('host') || `localhost:${PORT}`;
      const appBaseUrl = process.env.APP_URL || `${protocol}://${host}`;
      const receipt = await sendWhatsAppValidationAlert(mission, mission.latestRevision, appBaseUrl);
      const updated = recordWhatsAppReceipt(mission.id, receipt);
      res.json({ mission: updated, receipt });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'WhatsApp alert dispatch failed.';
      res.status(502).json({ error: message });
    }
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
  });
}

startServer().catch((err) => {
  console.error('Failed to start MissionDesk server:', err);
  process.exit(1);
});
