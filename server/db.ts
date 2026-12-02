import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AuditEvent,
  CvRevision,
  DispatchReceipt,
  MasterProfile,
  Mission,
  MissionStatus,
  TelegramReceipt,
} from '../src/shared/types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'missiondesk.sqlite');
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS profile (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS missions (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    company_or_partner TEXT NOT NULL,
    job_url TEXT NOT NULL,
    tjm TEXT NOT NULL,
    location TEXT NOT NULL,
    remote_policy TEXT NOT NULL,
    stack_json TEXT NOT NULL,
    raw_description TEXT NOT NULL,
    fit_score INTEGER NOT NULL,
    fit_summary TEXT NOT NULL,
    status TEXT NOT NULL,
    source TEXT NOT NULL,
    telegram_sent_at TEXT,
    last_telegram_receipt_json TEXT,
    vps_dispatch_receipt_json TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS cv_revisions (
    id TEXT PRIMARY KEY,
    mission_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    user_feedback TEXT,
    tailored_cv_json TEXT NOT NULL,
    diff_highlights_json TEXT NOT NULL,
    intro_pitch TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (mission_id) REFERENCES missions(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS audit_events (
    id TEXT PRIMARY KEY,
    mission_id TEXT,
    event_type TEXT NOT NULL,
    summary TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
`);

// Safe idempotent migration if upgrading an existing local SQLite database
const missionColumns = (
  db.prepare('PRAGMA table_info(missions)').all() as Array<{ name: string }>
).map((c) => c.name);
if (!missionColumns.includes('telegram_sent_at')) {
  db.exec('ALTER TABLE missions ADD COLUMN telegram_sent_at TEXT');
}
if (!missionColumns.includes('last_telegram_receipt_json')) {
  db.exec('ALTER TABLE missions ADD COLUMN last_telegram_receipt_json TEXT');
}
if (missionColumns.includes('whatsapp_sent_at')) {
  db.exec(
    'UPDATE missions SET telegram_sent_at = COALESCE(telegram_sent_at, whatsapp_sent_at) WHERE whatsapp_sent_at IS NOT NULL'
  );
}
if (missionColumns.includes('last_whatsapp_receipt_json')) {
  const legacyRows = db
    .prepare(
      'SELECT id, last_whatsapp_receipt_json FROM missions WHERE last_telegram_receipt_json IS NULL AND last_whatsapp_receipt_json IS NOT NULL'
    )
    .all() as Array<{ id: string; last_whatsapp_receipt_json: string }>;
  for (const r of legacyRows) {
    try {
      const parsed = JSON.parse(r.last_whatsapp_receipt_json) as {
        sentAt?: string;
        reviewUrl?: string;
        formattedMessage?: string;
      };
      const migrated: TelegramReceipt = {
        deliveryMode: 'preview_only',
        sentAt: parsed.sentAt || new Date().toISOString(),
        reviewUrl: parsed.reviewUrl || `/?view=mobile&mission=${r.id}`,
        formattedMessage: parsed.formattedMessage || '',
        statusMessage:
          'Prepared mobile alert preview. Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in Secrets to push live Telegram alerts.',
      };
      db.prepare('UPDATE missions SET last_telegram_receipt_json = ? WHERE id = ?').run(
        JSON.stringify(migrated),
        r.id
      );
    } catch {
      // Ignore malformed legacy payload
    }
  }
}

const DEFAULT_PROFILE: MasterProfile = {
  fullName: 'Alexandre Morel',
  title: 'Senior Freelance Data Engineer · Cloud Lakehouse & Analytics Platforms',
  email: 'alexandre.morel@data-craft.fr',
  phone: '+33 6 42 18 90 55',
  location: 'Paris, France',
  remotePreference: 'Full Remote or Hybrid Paris (max 2 days/week on-site)',
  targetTjm: 680,
  minTjm: 600,
  availability: 'Available in 2 weeks (end of current mission)',
  languages: 'French (Native), English (Fluent C1)',
  linkedinUrl: 'https://www.linkedin.com/in/alexandre-morel-data',
  summary:
    'Senior Data Engineer with 8+ years designing production Lakehouse architectures, real-time ingestion pipelines, and cost-governed analytics platforms on AWS and GCP. Track record of cutting cloud data warehouse spend by 35–45% while improving pipeline SLA reliability above 99.8% for European fintech, retail, and media teams.',
  preferredRoles: [
    'Senior Data Engineer',
    'Lead Data Engineer',
    'Data Platform Engineer',
    'Analytics Engineer (dbt / Spark)',
  ],
  skillGroups: [
    {
      category: 'Languages & Processing',
      items: ['Python', 'SQL', 'PySpark', 'Apache Spark', 'Pandas', 'Scala (working)'],
    },
    {
      category: 'Cloud & Lakehouse',
      items: ['AWS (S3, Glue, EMR, Lambda, Redshift, EventBridge)', 'GCP (BigQuery, Cloud Run, Pub/Sub)', 'Snowflake', 'Apache Iceberg', 'Delta Lake'],
    },
    {
      category: 'Orchestration & Transformation',
      items: ['Apache Airflow', 'dbt Core / Cloud', 'Dagster', 'Kafka', 'Airbyte'],
    },
    {
      category: 'Infrastructure & DataOps',
      items: ['Terraform', 'Docker', 'Kubernetes', 'GitLab CI/CD', 'GitHub Actions', 'Data Contracts & Great Expectations'],
    },
  ],
  experiences: [
    {
      id: 'exp-1',
      role: 'Lead Freelance Data Engineer',
      client: 'FinFlow Europe (Fintech · Series C)',
      period: 'Jan 2025 – Present',
      location: 'Paris / Hybrid',
      stack: ['AWS', 'PySpark', 'Apache Iceberg', 'Airflow', 'dbt', 'Terraform'],
      bullets: [
        'Architected a multi-tenant AWS Lakehouse on S3 + Apache Iceberg processing 1.4B monthly payment events with sub-15 minute freshness.',
        'Migrated 180 legacy SQL jobs into modular dbt models with automated CI data-quality gates, cutting weekly pipeline incidents by 72%.',
        'Optimized Spark EMR Serverless autoscaling and Parquet partitioning, reducing annual AWS compute spend by €145k (-38%).',
        'Built real-time API ingestion connectors via AWS EventBridge & Lambda feeding risk-scoring and regulatory reporting marts.',
      ],
    },
    {
      id: 'exp-2',
      role: 'Senior Freelance Data Platform Engineer',
      client: 'Maison Lumière Retail Group',
      period: 'Mar 2023 – Dec 2024',
      location: 'Paris / Remote',
      stack: ['GCP', 'BigQuery', 'dbt', 'Airflow', 'Python', 'Terraform', 'GitLab CI'],
      bullets: [
        'Designed the unified omnichannel customer & inventory data platform on GCP BigQuery serving 220+ business analysts across 6 countries.',
        'Implemented Infrastructure-as-Code with Terraform and GitLab CI/CD across Staging and Production GCP projects with zero-downtime deployments.',
        'Engineered high-throughput Python ERP & e-commerce REST API extractors with idempotent replay and schema drift alerting.',
        'Mentored 4 mid-level engineers on dbt best practices, SQL slot optimization, and FinOps cost attribution dashboards.',
      ],
    },
    {
      id: 'exp-3',
      role: 'Senior Data Engineer',
      client: 'NovaMedia Digital',
      period: 'Sep 2020 – Feb 2023',
      location: 'Paris',
      stack: ['Python', 'Kafka', 'Snowflake', 'Airflow', 'Docker', 'Kubernetes'],
      bullets: [
        'Built streaming clickstream ingestion pipelines with Kafka and Python microservices sustaining 18k events/sec peak traffic.',
        'Consolidated 9 siloed PostgreSQL databases into a governed Snowflake warehouse powering real-time editorial and ad-yield analytics.',
        'Introduced Great Expectations data contracts reducing downstream BI schema breakages from 12/quarter to 1/quarter.',
      ],
    },
  ],
  certifications: [
    'AWS Certified Data Engineer – Associate',
    'Google Cloud Professional Data Engineer',
    'dbt Analytics Engineering Certification',
  ],
  education: 'M.Sc. in Computer Science & Distributed Systems — INSA Lyon',
};

function seedIfEmpty(): void {
  const existingProfile = db.prepare('SELECT id FROM profile WHERE id = 1').get();
  const now = new Date().toISOString();

  if (!existingProfile) {
    db.prepare('INSERT INTO profile (id, data, updated_at) VALUES (1, ?, ?)').run(
      JSON.stringify(DEFAULT_PROFILE),
      now
    );
  }

  const missionCountRow = db.prepare('SELECT COUNT(*) as count FROM missions').get() as { count: number };
  if (missionCountRow.count === 0) {
    const m1Id = 'msn-collective-lakehouse';
    const m2Id = 'msn-collective-gcp-dbt';
    const m3Id = 'msn-collective-snowflake-lead';

    const insertMission = db.prepare(`
      INSERT INTO missions (
        id, title, company_or_partner, job_url, tjm, location, remote_policy,
        stack_json, raw_description, fit_score, fit_summary, status, source,
        telegram_sent_at, last_telegram_receipt_json, vps_dispatch_receipt_json,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertMission.run(
      m1Id,
      'Senior Data Engineer — AWS Lakehouse & API Ingestion',
      'Collective.work · Partner Client (Media & AdTech)',
      'https://www.collective.work/en/jobs',
      '650 – 700 €/j',
      'Paris (75)',
      'Hybrid · 2 days/week',
      JSON.stringify(['AWS', 'Python', 'PySpark', 'Apache Iceberg', 'Airflow', 'Terraform']),
      'We are looking for a Senior Freelance Data Engineer for a 6-month renewable mission in Paris (hybrid 2d/w). You will lead the evolution of our AWS S3 + Apache Iceberg Lakehouse, build resilient Python API ingestion flows via Lambda/EventBridge, industrialize Airflow DAGs, and drive FinOps compute optimization with Terraform IaC.',
      95,
      'Direct match with your current FinFlow AWS + Iceberg + EventBridge Lakehouse delivery and Terraform IaC background. TJM aligns with your €680/day target.',
      'awaiting_validation',
      'seeded',
      now,
      JSON.stringify({
        deliveryMode: 'preview_only',
        sentAt: now,
        reviewUrl: '/?view=mobile&mission=msn-collective-lakehouse',
        formattedMessage:
          'MissionDesk Alert (95% Fit)\nSenior Data Engineer — AWS Lakehouse & API Ingestion\nTJM: 650 – 700 €/j · Paris (Hybrid 2d/w)\nJob: https://www.collective.work/en/jobs\nCV v1 ready — tap to inspect CV and Validate before applying.',
        statusMessage:
          'Prepared mobile alert preview. Set TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in Secrets to push live Telegram notifications.',
      } satisfies TelegramReceipt),
      null,
      now,
      now
    );

    insertMission.run(
      m2Id,
      'Data Platform Engineer — GCP BigQuery, dbt & FinOps',
      'Collective.work · European Retail Scale-up',
      'https://www.collective.work/en/jobs',
      '620 – 680 €/j',
      'Paris / Full Remote FR',
      'Full Remote (France)',
      JSON.stringify(['GCP', 'BigQuery', 'dbt', 'Airflow', 'Python', 'Terraform', 'GitLab CI']),
      'Seeking an experienced freelance Data Platform Engineer (5+ years) to refactor our BigQuery analytics warehouse, introduce modular dbt governance, enforce Staging/Prod CI/CD in GitLab + Terraform, and reduce BigQuery slot costs across 150+ downstream Looker dashboards.',
      92,
      'Strong overlap with your Maison Lumière GCP BigQuery + dbt + GitLab CI/Terraform mission. Ready for one-click CV tailoring.',
      'discovered',
      'seeded',
      null,
      null,
      null,
      now,
      now
    );

    insertMission.run(
      m3Id,
      'Lead Data Engineer — Streaming Kafka & Snowflake',
      'Collective.work · B2B SaaS Fintech',
      'https://www.collective.work/en/jobs',
      '680 – 720 €/j',
      'Paris / Hybrid',
      'Hybrid · 1 day/week',
      JSON.stringify(['Python', 'Kafka', 'Snowflake', 'dbt', 'Airflow', 'Kubernetes']),
      'Lead Data Engineer needed to scale real-time Kafka event ingestion into Snowflake, establish Great Expectations data contracts, and coach a squad of 3 data engineers on CI/CD reliability.',
      88,
      'Strong technical alignment with NovaMedia Kafka/Snowflake and data contracts experience. Already validated and handed off.',
      'applied',
      'seeded',
      now,
      null,
      JSON.stringify({
        mode: 'bootstrap_handoff',
        environment: 'bootstrap',
        dispatchedAt: now,
        referenceId: 'BS-2026-0914',
        message: 'Validated on mobile. Tailored PDF CV v1 and intro pitch prepared for Collective.work submission.',
      } satisfies DispatchReceipt),
      now,
      now
    );

    const insertRevision = db.prepare(`
      INSERT INTO cv_revisions (
        id, mission_id, version, user_feedback, tailored_cv_json,
        diff_highlights_json, intro_pitch, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertRevision.run(
      'rev-m1-v1',
      m1Id,
      1,
      null,
      JSON.stringify({
        headline: 'Senior Freelance Data Engineer — AWS Lakehouse (Iceberg, PySpark) & API Ingestion',
        summary:
          'Senior Freelance Data Engineer with 8+ years architecting production AWS Lakehouse platforms (S3, Apache Iceberg, PySpark, EMR Serverless) and high-reliability Python API ingestion pipelines via EventBridge & Lambda. Proven track record reducing AWS compute bills by 38% (€145k/yr) while industrializing Airflow DAGs and Terraform IaC across Staging and Production environments.',
        tjmFraming: 'Target TJM: 680 €/day (within 650–700 €/day budget)',
        availabilityLine: 'Available in 2 weeks · Paris Hybrid (2 days/week)',
        skillGroups: [
          {
            category: 'AWS Lakehouse & Ingestion (Core Match)',
            items: ['AWS S3', 'Apache Iceberg', 'PySpark', 'AWS Glue & EMR Serverless', 'EventBridge', 'AWS Lambda', 'Python REST APIs'],
          },
          {
            category: 'Orchestration, Transformation & FinOps',
            items: ['Apache Airflow', 'dbt Core', 'Parquet Partitioning', 'Cloud FinOps (-38% spend)', 'Great Expectations'],
          },
          {
            category: 'Infrastructure as Code & CI/CD',
            items: ['Terraform', 'Docker', 'Kubernetes', 'GitLab CI/CD', 'GitHub Actions'],
          },
        ],
        experiences: [
          {
            role: 'Lead Freelance Data Engineer — AWS Lakehouse & API Ingestion',
            client: 'FinFlow Europe (Fintech · Series C)',
            period: 'Jan 2025 – Present',
            location: 'Paris / Hybrid',
            stack: ['AWS S3', 'Apache Iceberg', 'PySpark', 'Airflow', 'EventBridge', 'Lambda', 'Terraform'],
            bullets: [
              'Architected a multi-tenant AWS S3 + Apache Iceberg Lakehouse processing 1.4B monthly events with sub-15 minute freshness SLAs.',
              'Engineered resilient Python API ingestion connectors using AWS EventBridge & Lambda with idempotent replay and schema validation.',
              'Drove AWS FinOps optimization across EMR Serverless autoscaling and Parquet partitioning, cutting annual compute spend by €145k (-38%).',
              'Industrialized 180+ orchestrated Airflow & dbt pipelines with automated CI quality gates, reducing weekly incidents by 72%.',
            ],
          },
          {
            role: 'Senior Freelance Data Platform Engineer',
            client: 'Maison Lumière Retail Group',
            period: 'Mar 2023 – Dec 2024',
            location: 'Paris / Remote',
            stack: ['Python', 'Airflow', 'Terraform', 'GitLab CI', 'BigQuery', 'dbt'],
            bullets: [
              'Built high-throughput Python ERP & e-commerce API extractors with automated schema-drift alerting and retry dead-letter queues.',
              'Standardized Staging and Production cloud deployments using Terraform IaC and GitLab CI/CD with zero-downtime rollouts.',
              'Mentored 4 data engineers on FinOps attribution, orchestration resilience, and testing standards.',
            ],
          },
          {
            role: 'Senior Data Engineer',
            client: 'NovaMedia Digital',
            period: 'Sep 2020 – Feb 2023',
            location: 'Paris',
            stack: ['Python', 'Kafka', 'Airflow', 'Docker', 'Kubernetes', 'Snowflake'],
            bullets: [
              'Delivered real-time digital media & ad-yield ingestion pipelines sustaining 18k events/sec peak load in Python and Kafka.',
              'Established Great Expectations data contracts reducing downstream BI breakages from 12/quarter to 1/quarter.',
            ],
          },
        ],
        certifications: [
          'AWS Certified Data Engineer – Associate',
          'dbt Analytics Engineering Certification',
          'Google Cloud Professional Data Engineer',
        ],
        education: 'M.Sc. in Computer Science & Distributed Systems — INSA Lyon',
      }),
      JSON.stringify([
        {
          section: 'Headline & Positioning',
          changeType: 'refined',
          before: 'Senior Freelance Data Engineer · Cloud Lakehouse & Analytics Platforms',
          after: 'Senior Freelance Data Engineer — AWS Lakehouse (Iceberg, PySpark) & API Ingestion',
          rationale: 'Mirrors the exact Collective.work mission title and prioritizes AWS Iceberg + API ingestion keywords for ATS and client screening.',
        },
        {
          section: 'Technical Skills Ordering',
          changeType: 'reordered',
          before: 'Languages & Processing first, mixed AWS/GCP/Snowflake cluster',
          after: 'Promoted AWS S3, Apache Iceberg, EventBridge, Lambda & PySpark into top Core Match group',
          rationale: 'Removes noise from non-target warehouses so the recruiter sees 100% stack match within the first 5 seconds.',
        },
        {
          section: 'FinFlow Europe Experience',
          changeType: 'emphasized',
          before: 'API ingestion listed as bullet #4 below dbt migration',
          after: 'Elevated AWS EventBridge/Lambda API ingestion to bullet #2 and highlighted €145k (-38%) AWS FinOps savings',
          rationale: 'Directly answers the mission’s core mandate: resilient API ingestion and AWS FinOps compute governance.',
        },
        {
          section: 'NovaMedia Digital Experience',
          changeType: 'refined',
          before: 'General clickstream & editorial warehouse framing',
          after: 'Highlighted digital media & ad-yield peak traffic (18k events/sec)',
          rationale: 'Connects prior domain context directly to the Media & AdTech client industry.',
        },
      ]),
      'Bonjour,\n\nArrivant en fin de mission chez FinFlow Europe dans 2 semaines, votre recherche d’un Senior Data Engineer AWS Lakehouse & API Ingestion sur Collective.work correspond très directement à mon périmètre actuel.\n\nSur les 14 derniers mois, j’ai conçu un Lakehouse AWS S3 + Apache Iceberg (1,4 Md d’événements/mois), mis en production des connecteurs d’ingestion API Python via EventBridge/Lambda et réduit la facture compute AWS de 38% (-145 k€/an) tout en industrialisant Airflow et Terraform. J’ai également évolué dans le secteur Media/AdTech (NovaMedia, 18k events/sec).\n\nJe suis disponible sous 2 semaines en hybride Paris (2j/sem) sur un TJM de 680 €/j. Disponible cette semaine pour un échange technique de 20 minutes.\n\nBien cordialement,\nAlexandre Morel',
      now
    );

    insertRevision.run(
      'rev-m3-v1',
      m3Id,
      1,
      null,
      JSON.stringify({
        headline: 'Lead Freelance Data Engineer — Real-Time Kafka, Snowflake & Data Contracts',
        summary:
          'Lead Freelance Data Engineer with 8+ years building high-throughput streaming pipelines (Kafka, Python, 18k events/sec) into Snowflake and enforcing strict Great Expectations data contracts across fintech and media platforms.',
        tjmFraming: 'Target TJM: 700 €/day',
        availabilityLine: 'Available in 2 weeks · Paris Hybrid (1 day/week)',
        skillGroups: [
          { category: 'Streaming & Warehouse', items: ['Kafka', 'Snowflake', 'Python', 'SQL', 'dbt Core', 'Airflow'] },
          { category: 'Quality & Platform', items: ['Great Expectations', 'Kubernetes', 'Docker', 'Terraform', 'GitLab CI/CD'] },
        ],
        experiences: DEFAULT_PROFILE.experiences.map(({ role, client, period, location, stack, bullets }) => ({
          role,
          client,
          period,
          location,
          stack,
          bullets,
        })),
        certifications: DEFAULT_PROFILE.certifications,
        education: DEFAULT_PROFILE.education,
      }),
      JSON.stringify([
        {
          section: 'Headline & Summary',
          changeType: 'emphasized',
          before: 'AWS & GCP Lakehouse focus',
          after: 'Led with Kafka streaming (18k events/sec), Snowflake consolidation, and Great Expectations contracts',
          rationale: 'Aligns directly with the B2B Fintech’s Kafka + Snowflake squad leadership need.',
        },
      ]),
      'Bonjour,\n\nVotre mission Lead Data Engineer Kafka & Snowflake correspond à mon expérience en ingestion temps réel (18k events/s) et mise en place de data contracts (Great Expectations) en environnement Fintech. Disponible sous 2 semaines (TJM 700 €/j).',
      now
    );

    const insertAudit = db.prepare(
      'INSERT INTO audit_events (id, mission_id, event_type, summary, created_at) VALUES (?, ?, ?, ?, ?)'
    );
    insertAudit.run(
      crypto.randomUUID(),
      m1Id,
      'cv_tailored',
      'Tailored CV v1 + 4 diff highlights prepared for AWS Lakehouse & API Ingestion.',
      now
    );
    insertAudit.run(
      crypto.randomUUID(),
      m3Id,
      'application_dispatched',
      'Validated on mobile and recorded bootstrap handoff (BS-2026-0914).',
      now
    );
  }
}

seedIfEmpty();

export function getMasterProfile(): MasterProfile {
  const row = db.prepare('SELECT data FROM profile WHERE id = 1').get() as { data: string } | undefined;
  if (!row) return DEFAULT_PROFILE;
  return JSON.parse(row.data) as MasterProfile;
}

export function saveMasterProfile(profile: MasterProfile): MasterProfile {
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO profile (id, data, updated_at) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at'
  ).run(JSON.stringify(profile), now);
  logAuditEvent(null, 'profile_updated', `Updated Master Profile (${profile.fullName}, Target TJM ${profile.targetTjm} €/j).`);
  return profile;
}

interface MissionRow {
  id: string;
  title: string;
  company_or_partner: string;
  job_url: string;
  tjm: string;
  location: string;
  remote_policy: string;
  stack_json: string;
  raw_description: string;
  fit_score: number;
  fit_summary: string;
  status: MissionStatus;
  source: 'seeded' | 'collective_search' | 'url_import';
  telegram_sent_at: string | null;
  last_telegram_receipt_json: string | null;
  vps_dispatch_receipt_json: string | null;
  created_at: string;
  updated_at: string;
}

interface RevisionRow {
  id: string;
  mission_id: string;
  version: number;
  user_feedback: string | null;
  tailored_cv_json: string;
  diff_highlights_json: string;
  intro_pitch: string;
  created_at: string;
}

function hydrateRevisions(missionId: string): CvRevision[] {
  const rows = db
    .prepare('SELECT * FROM cv_revisions WHERE mission_id = ? ORDER BY version DESC')
    .all(missionId) as RevisionRow[];
  return rows.map((r) => ({
    id: r.id,
    missionId: r.mission_id,
    version: r.version,
    userFeedback: r.user_feedback,
    tailoredCv: JSON.parse(r.tailored_cv_json),
    diffHighlights: JSON.parse(r.diff_highlights_json),
    introPitch: r.intro_pitch,
    createdAt: r.created_at,
  }));
}

function hydrateMission(row: MissionRow): Mission {
  const revisions = hydrateRevisions(row.id);
  return {
    id: row.id,
    title: row.title,
    companyOrPartner: row.company_or_partner,
    jobUrl: row.job_url,
    tjm: row.tjm,
    location: row.location,
    remotePolicy: row.remote_policy,
    stack: JSON.parse(row.stack_json),
    rawDescription: row.raw_description,
    fitScore: row.fit_score,
    fitSummary: row.fit_summary,
    status: row.status,
    source: row.source,
    telegramSentAt: row.telegram_sent_at,
    lastTelegramReceipt: row.last_telegram_receipt_json ? JSON.parse(row.last_telegram_receipt_json) : null,
    vpsDispatchReceipt: row.vps_dispatch_receipt_json ? JSON.parse(row.vps_dispatch_receipt_json) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    latestRevision: revisions[0] ?? null,
    revisions,
  };
}

export function listMissions(): Mission[] {
  const rows = db.prepare('SELECT * FROM missions ORDER BY updated_at DESC, created_at DESC').all() as MissionRow[];
  return rows.map(hydrateMission);
}

export function getMissionById(id: string): Mission | null {
  const row = db.prepare('SELECT * FROM missions WHERE id = ?').get(id) as MissionRow | undefined;
  if (!row) return null;
  return hydrateMission(row);
}

export function createMission(input: {
  title: string;
  companyOrPartner: string;
  jobUrl: string;
  tjm: string;
  location: string;
  remotePolicy: string;
  stack: string[];
  rawDescription: string;
  fitScore: number;
  fitSummary: string;
  source: 'collective_search' | 'url_import';
}): Mission {
  const id = `msn-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO missions (
      id, title, company_or_partner, job_url, tjm, location, remote_policy,
      stack_json, raw_description, fit_score, fit_summary, status, source,
      telegram_sent_at, last_telegram_receipt_json, vps_dispatch_receipt_json,
      created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'discovered', ?, NULL, NULL, NULL, ?, ?)
  `).run(
    id,
    input.title,
    input.companyOrPartner,
    input.jobUrl,
    input.tjm,
    input.location,
    input.remotePolicy,
    JSON.stringify(input.stack),
    input.rawDescription,
    Math.max(0, Math.min(100, Math.round(input.fitScore))),
    input.fitSummary,
    input.source,
    now,
    now
  );
  logAuditEvent(id, 'mission_ingested', `Ingested mission "${input.title}" (${input.tjm}).`);
  return getMissionById(id)!;
}

export function saveRevision(
  missionId: string,
  payload: {
    userFeedback: string | null;
    tailoredCv: CvRevision['tailoredCv'];
    diffHighlights: CvRevision['diffHighlights'];
    introPitch: string;
  }
): Mission {
  const existing = db
    .prepare('SELECT MAX(version) as maxVer FROM cv_revisions WHERE mission_id = ?')
    .get(missionId) as { maxVer: number | null };
  const nextVersion = (existing?.maxVer ?? 0) + 1;
  const revId = `rev-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO cv_revisions (
      id, mission_id, version, user_feedback, tailored_cv_json,
      diff_highlights_json, intro_pitch, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    revId,
    missionId,
    nextVersion,
    payload.userFeedback,
    JSON.stringify(payload.tailoredCv),
    JSON.stringify(payload.diffHighlights),
    payload.introPitch,
    now
  );

  db.prepare('UPDATE missions SET status = ?, updated_at = ? WHERE id = ?').run(
    'awaiting_validation',
    now,
    missionId
  );

  logAuditEvent(
    missionId,
    payload.userFeedback ? 'cv_revised' : 'cv_tailored',
    payload.userFeedback
      ? `Generated CV v${nextVersion} applying correction: "${payload.userFeedback.slice(0, 90)}"`
      : `Generated tailored CV v${nextVersion} with ${payload.diffHighlights.length} diff highlights.`
  );

  return getMissionById(missionId)!;
}

export function updateMissionStatus(
  missionId: string,
  status: MissionStatus,
  dispatchReceipt?: DispatchReceipt | null
): Mission | null {
  const now = new Date().toISOString();
  if (dispatchReceipt !== undefined) {
    db.prepare(
      'UPDATE missions SET status = ?, vps_dispatch_receipt_json = ?, updated_at = ? WHERE id = ?'
    ).run(status, dispatchReceipt ? JSON.stringify(dispatchReceipt) : null, now, missionId);
  } else {
    db.prepare('UPDATE missions SET status = ?, updated_at = ? WHERE id = ?').run(status, now, missionId);
  }
  return getMissionById(missionId);
}

export function recordTelegramReceipt(missionId: string, receipt: TelegramReceipt): Mission | null {
  const now = new Date().toISOString();
  db.prepare(
    'UPDATE missions SET telegram_sent_at = ?, last_telegram_receipt_json = ?, updated_at = ? WHERE id = ?'
  ).run(receipt.sentAt, JSON.stringify(receipt), now, missionId);
  logAuditEvent(missionId, 'telegram_alert', `Telegram alert (${receipt.deliveryMode}): ${receipt.statusMessage}`);
  return getMissionById(missionId);
}

export function deleteMission(missionId: string): boolean {
  const res = db.prepare('DELETE FROM missions WHERE id = ?').run(missionId);
  return res.changes > 0;
}

export function logAuditEvent(missionId: string | null, eventType: string, summary: string): void {
  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO audit_events (id, mission_id, event_type, summary, created_at) VALUES (?, ?, ?, ?, ?)'
  ).run(crypto.randomUUID(), missionId, eventType, summary, now);
}

export function listAuditEvents(limit = 30): AuditEvent[] {
  const rows = db
    .prepare('SELECT id, mission_id, event_type, summary, created_at FROM audit_events ORDER BY created_at DESC LIMIT ?')
    .all(limit) as Array<{
    id: string;
    mission_id: string | null;
    event_type: string;
    summary: string;
    created_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    missionId: r.mission_id,
    eventType: r.event_type,
    summary: r.summary,
    createdAt: r.created_at,
  }));
}
