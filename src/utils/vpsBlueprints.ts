import JSZip from 'jszip';
import type { VpsBlueprintFile, VpsEnvironment } from '../shared/types';

export function buildVpsBlueprintFiles(
  env: VpsEnvironment,
  appBaseUrl: string
): VpsBlueprintFile[] {
  const isProd = env === 'production';
  const domainPlaceholder = isProd ? 'missiondesk.yourdomain.com' : 'staging.missiondesk.yourdomain.com';
  const workerDomain = isProd ? 'worker.yourdomain.com' : 'staging-worker.yourdomain.com';
  const dryRunFlag = isProd ? 'false' : 'true';
  const portControl = isProd ? '3000' : '3001';
  const portWorker = isProd ? '4000' : '4001';

  const dockerCompose = `services:
  missiondesk-control-plane:
    build:
      context: .
      dockerfile: Dockerfile.control-plane
    container_name: missiondesk-app-${env}
    restart: unless-stopped
    env_file:
      - .env.${env}
    environment:
      NODE_ENV: production
      PORT: 3000
      VPS_ENVIRONMENT: ${env}
      VPS_WORKER_URL: https://${workerDomain}/api/apply
    volumes:
      - missiondesk_${env}_data:/app/data
    networks:
      - missiondesk_${env}_net

  collective-playwright-worker:
    build:
      context: ./worker
      dockerfile: Dockerfile
    container_name: missiondesk-worker-${env}
    restart: unless-stopped
    env_file:
      - .env.${env}
    environment:
      PORT: 4000
      VPS_ENVIRONMENT: ${env}
      DRY_RUN: "${dryRunFlag}"
      SESSION_STORAGE_PATH: /data/collective-session.json
      ARTIFACT_DIR: /data/artifacts
    volumes:
      - worker_${env}_state:/data
    shm_size: "1gb"
    networks:
      - missiondesk_${env}_net

  caddy:
    image: caddy:2-alpine
    container_name: missiondesk-caddy-${env}
    restart: unless-stopped
    ports:
      - "${isProd ? '80:80' : '8080:80'}"
      - "${isProd ? '443:443' : '8443:443'}"
    volumes:
      - ./Caddyfile.${env}:/etc/caddy/Caddyfile:ro
      - caddy_${env}_data:/data
      - caddy_${env}_config:/config
    networks:
      - missiondesk_${env}_net

volumes:
  missiondesk_${env}_data:
  worker_${env}_state:
  caddy_${env}_data:
  caddy_${env}_config:

networks:
  missiondesk_${env}_net:
    driver: bridge
`;

  const envTemplate = `# MissionDesk ${env.toUpperCase()} Environment Configuration
# Copy to .env.${env} on your VPS and populate with real secrets.

APP_URL=https://${domainPlaceholder}
GEMINI_API_KEY=your_gemini_api_key

# Telegram Bot API (create bot via @BotFather, get chat ID via @userinfobot)
TELEGRAM_BOT_TOKEN=your_telegram_bot_token
TELEGRAM_CHAT_ID=your_numeric_telegram_chat_id

# Optional: Secret token for one-tap "Validate before applying" Telegram webhook callbacks
TELEGRAM_WEBHOOK_SECRET=generate_with_openssl_rand_hex_24

# Shared HMAC-SHA256 secret shared between Control Plane and Playwright Worker
VPS_WORKER_SECRET=generate_with_openssl_rand_hex_32
VPS_ENVIRONMENT=${env}
DRY_RUN=${dryRunFlag}
`;

  const caddyfile = `${domainPlaceholder} {
  reverse_proxy missiondesk-control-plane:${portControl === '3000' ? '3000' : '3000'}
}

${workerDomain} {
  reverse_proxy collective-playwright-worker:${portWorker === '4000' ? '4000' : '4000'}
}
`;

  const workerTs = `import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { chromium } from 'playwright';

const app = express();
app.use(express.json({ limit: '4mb' }));

const PORT = Number(process.env.PORT) || 4000;
const WORKER_SECRET = process.env.VPS_WORKER_SECRET || '';
const DRY_RUN = process.env.DRY_RUN !== 'false';
const SESSION_PATH = process.env.SESSION_STORAGE_PATH || '/data/collective-session.json';
const ARTIFACT_DIR = process.env.ARTIFACT_DIR || '/data/artifacts';

fs.mkdirSync(ARTIFACT_DIR, { recursive: true });

function verifySignature(rawBody: string, headerSig: string | undefined): boolean {
  if (!WORKER_SECRET) return false;
  if (!headerSig) return false;
  const expected = crypto.createHmac('sha256', WORKER_SECRET).update(rawBody).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(headerSig));
}

app.get('/health', (_req, res) => {
  res.json({
    ok: true,
    environment: process.env.VPS_ENVIRONMENT || 'staging',
    dryRun: DRY_RUN,
    hasCollectiveSession: fs.existsSync(SESSION_PATH),
  });
});

app.post('/api/apply', async (req, res) => {
  const rawBody = JSON.stringify(req.body);
  const sig = req.header('X-MissionDesk-Signature');
  if (!verifySignature(rawBody, sig)) {
    res.status(401).json({ error: 'Invalid HMAC signature.' });
    return;
  }

  const { referenceId, mission, application } = req.body;
  if (!mission?.jobUrl || !application?.introPitch) {
    res.status(400).json({ error: 'Missing mission.jobUrl or application.introPitch.' });
    return;
  }

  if (!fs.existsSync(SESSION_PATH)) {
    res.status(412).json({
      error: 'Collective.work Playwright session file missing. Run npm run login:collective once to save storageState.',
    });
    return;
  }

  // Acknowledge immediately and execute Playwright in background
  res.status(202).json({
    accepted: true,
    referenceId,
    dryRun: DRY_RUN,
  });

  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ storageState: SESSION_PATH });
    const page = await context.newPage();
    await page.goto(mission.jobUrl, { waitUntil: 'networkidle', timeout: 45_000 });

    // Locate Collective.work "Candidature rapide" / Apply flow
    const applyBtn = page.getByRole('button', { name: /candidature|apply|postuler/i }).first();
    if (await applyBtn.isVisible({ timeout: 8_000 }).catch(() => false)) {
      await applyBtn.click();
    }

    const messageBox = page.locator('textarea').first();
    if (await messageBox.isVisible({ timeout: 8_000 }).catch(() => false)) {
      await messageBox.fill(application.introPitch);
    }

    const proofFile = path.join(ARTIFACT_DIR, \`\${referenceId}-\${DRY_RUN ? 'staging-dryrun' : 'prod'}.png\`);
    await page.screenshot({ path: proofFile, fullPage: true });

    if (!DRY_RUN) {
      const submitBtn = page.getByRole('button', { name: /envoyer|confirmer|submit/i }).first();
      await submitBtn.click();
      await page.waitForTimeout(2500);
      await page.screenshot({
        path: path.join(ARTIFACT_DIR, \`\${referenceId}-prod-confirmed.png\`),
        fullPage: true,
      });
    }
    console.log(\`[\${referenceId}] Completed (\${DRY_RUN ? 'STAGING DRY-RUN' : 'PROD SUBMITTED'}). Proof: \${proofFile}\`);
  } catch (err) {
    console.error(\`[\${referenceId}] Playwright apply failed:\`, err);
  } finally {
    await browser.close();
  }
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(\`Collective.work Playwright worker listening on :\${PORT} (DRY_RUN=\${DRY_RUN})\`);
});
`;

  const workerDockerfile = `FROM mcr.microsoft.com/playwright:v1.52.0-noble

WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY collective-applier.ts ./

EXPOSE 4000
CMD ["npx", "tsx", "collective-applier.ts"]
`;

  const deployGuide = `# MissionDesk Two-Environment VPS Deployment Guide (${env.toUpperCase()})

## Why Bootstrap Here First, Then Graduate to Two VPS Environments
1. **Bootstrap Phase (Active Now at ${appBaseUrl})**:
   - Validate your Senior Data Engineer profile, Gemini CV tailoring quality, ATS PDF output, and phone review cadence immediately—zero DevOps delay while ending your current mission.
2. **Staging Environment (VPS · Dry-Run Mode)**:
   - Runs \`docker-compose.staging.yml\` with \`DRY_RUN=true\`.
   - When you tap **"Validate before applying"** on your phone, Playwright opens Collective.work using your authenticated session, fills your tailored pitch, and saves a full-page screenshot in \`/data/artifacts/\` **without clicking final Submit**.
3. **Production Environment (VPS · Live Apply)**:
   - Runs \`docker-compose.prod.yml\` with \`DRY_RUN=false\` in an isolated Docker network and volume.
   - Only promote to Production after verifying 3 consecutive Staging dry-run screenshots.

## Quick Start on a Fresh Ubuntu VPS (2 vCPU / 4 GB RAM)
\`\`\`bash
# 1. Install Docker & Compose plugin
curl -fsSL https://get.docker.com | sh

# 2. Configure environment secrets
cp .env.${env}.example .env.${env}
openssl rand -hex 32   # Paste into VPS_WORKER_SECRET

# 3. Capture your authenticated Collective.work session once (locally, then scp to VPS)
npx playwright codegen --save-storage=collective-session.json https://www.collective.work

# 4. Launch ${env} stack
docker compose -f docker-compose.${env}.yml up -d --build
\`\`\`

## Connecting Your Bootstrap Instance Directly to the VPS Worker
Before migrating the Control Plane off AI Studio, you can keep using this hosted UI and simply set:
- \`VPS_WORKER_URL=https://${workerDomain}/api/apply\`
- \`VPS_WORKER_SECRET=<same 32-byte hex secret>\`
- \`VPS_ENVIRONMENT=${env}\`
`;

  return [
    {
      path: `docker-compose.${env}.yml`,
      language: 'yaml',
      description: isProd
        ? 'Production stack with live Playwright submission (DRY_RUN=false) and isolated volumes.'
        : 'Staging stack with Playwright dry-run guard (DRY_RUN=true) capturing proof screenshots only.',
      content: dockerCompose,
    },
    {
      path: 'worker/collective-applier.ts',
      language: 'typescript',
      description: 'HMAC-verified Playwright worker that logs into Collective.work via saved session state and submits your validated CV + pitch.',
      content: workerTs,
    },
    {
      path: 'worker/Dockerfile',
      language: 'dockerfile',
      description: 'Official Playwright Chromium container image for the Collective.work application worker.',
      content: workerDockerfile,
    },
    {
      path: `Caddyfile.${env}`,
      language: 'caddyfile',
      description: 'Automatic HTTPS TLS termination for Telegram Bot webhook callbacks and signed worker webhooks.',
      content: caddyfile,
    },
    {
      path: `.env.${env}.example`,
      language: 'bash',
      description: `Environment variable template for ${env} secrets and dry-run toggle.`,
      content: envTemplate,
    },
    {
      path: 'DEPLOY_GUIDE.md',
      language: 'markdown',
      description: 'Step-by-step rollout checklist from Bootstrap -> Staging Dry-Run -> Production Live Apply.',
      content: deployGuide,
    },
  ];
}

export async function downloadVpsKitZip(appBaseUrl: string): Promise<void> {
  const zip = new JSZip();
  const stagingFiles = buildVpsBlueprintFiles('staging', appBaseUrl);
  const prodFiles = buildVpsBlueprintFiles('production', appBaseUrl);

  const seen = new Set<string>();
  for (const file of [...stagingFiles, ...prodFiles]) {
    if (seen.has(file.path)) continue;
    seen.add(file.path);
    zip.file(file.path, file.content);
  }

  zip.file(
    'worker/package.json',
    JSON.stringify(
      {
        name: 'missiondesk-collective-worker',
        private: true,
        type: 'module',
        dependencies: {
          express: '^4.21.2',
          playwright: '^1.52.0',
          tsx: '^4.21.0',
        },
      },
      null,
      2
    )
  );

  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'missiondesk-vps-staging-prod-kit.zip';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
