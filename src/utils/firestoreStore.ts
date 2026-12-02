import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  CvRevision,
  DispatchReceipt,
  ExperienceItem,
  MasterProfile,
  Mission,
  MissionStatus,
  SkillGroup,
  TelegramReceipt,
} from '../shared/types';

function clampString(value: unknown, maxLen: number, fallback = ''): string {
  const raw = typeof value === 'string' ? value : fallback;
  return raw.length > maxLen ? raw.slice(0, maxLen) : raw;
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function sanitizeStringArray(value: unknown, maxItems: number, maxItemLen = 200): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .slice(0, maxItems)
    .map((v) => clampString(v.trim(), maxItemLen));
}

function sanitizeSkillGroups(value: unknown): SkillGroup[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 20).map((group) => {
    const g = (group ?? {}) as Partial<SkillGroup>;
    return {
      category: clampString(g.category ?? 'Core Skills', 120, 'Core Skills'),
      items: sanitizeStringArray(g.items, 30, 80),
    };
  });
}

function sanitizeExperiences(value: unknown): ExperienceItem[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 30).map((exp, idx) => {
    const e = (exp ?? {}) as Partial<ExperienceItem>;
    return {
      id: clampString(e.id || `exp-${idx + 1}`, 64, `exp-${idx + 1}`),
      role: clampString(e.role, 160),
      client: clampString(e.client, 160),
      period: clampString(e.period, 80),
      location: clampString(e.location, 120),
      stack: sanitizeStringArray(e.stack, 25, 80),
      bullets: sanitizeStringArray(e.bullets, 15, 500),
    };
  });
}

function stripUndefinedDeep<T>(input: T): T {
  if (input === null || input === undefined) return input;
  if (Array.isArray(input)) {
    return input.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (typeof input === 'object' && !(input instanceof Timestamp)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return input;
}

export function sanitizeMissionId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_\-]/g, '-').slice(0, 120);
  return cleaned || `msn-${Date.now()}`;
}

function sanitizeProfileFields(profile: MasterProfile) {
  return {
    fullName: clampString(profile.fullName?.trim() || 'Senior Freelance Data Engineer', 140),
    title: clampString(profile.title ?? '', 240),
    email: clampString(profile.email ?? '', 180),
    phone: clampString(profile.phone ?? '', 60),
    location: clampString(profile.location ?? '', 140),
    remotePreference: clampString(profile.remotePreference ?? '', 200),
    targetTjm: clampNumber(profile.targetTjm, 0, 10000, 680),
    minTjm: clampNumber(profile.minTjm, 0, 10000, 620),
    availability: clampString(profile.availability ?? '', 200),
    languages: clampString(profile.languages ?? '', 200),
    linkedinUrl: clampString(profile.linkedinUrl ?? '', 300),
    summary: clampString(profile.summary ?? '', 4000),
    preferredRoles: sanitizeStringArray(profile.preferredRoles, 20, 120),
    skillGroups: sanitizeSkillGroups(profile.skillGroups),
    experiences: sanitizeExperiences(profile.experiences),
    certifications: sanitizeStringArray(profile.certifications, 30, 180),
    education: clampString(profile.education ?? '', 1000),
  };
}

function timestampToIso(value: unknown): string {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (typeof value === 'string' && value.length > 0) {
    return value;
  }
  return new Date().toISOString();
}

function buildInitialProfile(user: User): MasterProfile {
  return {
    fullName: clampString(user.displayName?.trim() || 'Senior Freelance Data Engineer', 140),
    title: 'Senior Freelance Data Engineer · Cloud Data Platforms & Analytics Engineering',
    email: clampString(user.email ?? '', 180),
    phone: '',
    location: 'Paris, France',
    remotePreference: 'Full remote or hybrid (1–2 days/week)',
    targetTjm: 680,
    minTjm: 620,
    availability: 'Available immediately (5 days/week)',
    languages: 'French (Native), English (Fluent)',
    linkedinUrl: '',
    summary:
      'Import your existing PDF or text CV above to prefill your complete Master Data Engineer profile permanently across sessions.',
    preferredRoles: [
      'Senior Data Engineer',
      'Lead Data Engineer',
      'Analytics Engineer',
      'Cloud Data Platform Engineer',
    ],
    skillGroups: [
      { category: 'Data Engineering & Orchestration', items: ['Python', 'SQL', 'PySpark', 'dbt', 'Apache Airflow'] },
      { category: 'Cloud & Lakehouse', items: ['GCP / BigQuery', 'AWS', 'Snowflake', 'Databricks', 'Terraform'] },
    ],
    experiences: [],
    certifications: [],
    education: '',
  };
}

interface StarterMissionSeed {
  id: string;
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
}

const STARTER_MISSIONS: StarterMissionSeed[] = [
  {
    id: 'msn-collective-lakehouse',
    title: 'Senior Data Engineer — AWS Lakehouse, Spark & dbt',
    companyOrPartner: 'Collective.work · European FinTech Scale-up',
    jobUrl: 'https://www.collective.work/en/jobs',
    tjm: '680 – 760 €/day',
    location: 'Paris, France',
    remotePolicy: 'Hybrid (1 day/week) or Full Remote FR',
    stack: ['Python', 'PySpark', 'dbt', 'AWS', 'Airflow', 'Iceberg', 'Terraform'],
    rawDescription:
      'Lead the migration of legacy batch ETL workloads onto an AWS S3 + Apache Iceberg lakehouse orchestrated with Airflow and modeled in dbt. Own CI/CD deployments across staging and production via Terraform, enforce data quality SLAs, and partner with Finance and Risk teams.',
    fitScore: 94,
    fitSummary:
      'Strong stack alignment across Python, PySpark, dbt, Airflow, AWS, and Terraform. Prepare a tailored CV to generate custom diff highlights from your Master Profile.',
  },
  {
    id: 'msn-collective-gcp-dbt',
    title: 'Lead Analytics & Data Engineer — GCP BigQuery, dbt & Airbyte',
    companyOrPartner: 'Collective.work · European Climate-Tech SaaS',
    jobUrl: 'https://www.collective.work/en/jobs',
    tjm: '650 – 720 €/day',
    location: 'Remote (France / EU)',
    remotePolicy: 'Full Remote',
    stack: ['GCP', 'BigQuery', 'dbt', 'Python', 'Airflow', 'Terraform', 'SQL'],
    rawDescription:
      'Design and scale the core BigQuery + dbt warehouse powering customer carbon-accounting dashboards. Establish CI testing, incremental partition strategies, cost governance, and clean semantic models for executive reporting.',
    fitScore: 91,
    fitSummary:
      'High alignment with GCP BigQuery, dbt modeling, and cost-optimization patterns. Full-remote terms fit your freelance criteria.',
  },
  {
    id: 'msn-collective-snowflake-lead',
    title: 'Senior Data Platform Engineer — Snowflake, Kafka & Python',
    companyOrPartner: 'Collective.work · Retail Logistics Group',
    jobUrl: 'https://www.collective.work/en/jobs',
    tjm: '660 – 740 €/day',
    location: 'Lyon / Remote France',
    remotePolicy: 'Remote (1 day/month on-site)',
    stack: ['Snowflake', 'Kafka', 'Python', 'dbt', 'Airflow', 'Docker', 'SQL'],
    rawDescription:
      'Build real-time shipment telemetry ingestion into Snowflake using Kafka consumers and Python microservices, combined with dbt transformations for supply-chain SLA tracking and FinOps warehouse sizing.',
    fitScore: 88,
    fitSummary:
      'Solid fit across Snowflake, Kafka streaming ingestion, Python, and dbt. Ready to tailor once your Master Profile is updated.',
  },
];

export async function ensureUserWorkspace(user: User): Promise<void> {
  const userPath = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);

  let exists = false;
  try {
    const snap = await getDoc(userRef);
    exists = snap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, userPath);
  }

  if (!exists) {
    const initialProfile = buildInitialProfile(user);
    const payload = {
      ownerId: user.uid,
      ...sanitizeProfileFields(initialProfile),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    try {
      await setDoc(userRef, payload);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, userPath);
    }

    // Seed clean sample Collective.work missions WITHOUT any pre-baked CVs
    for (const seed of STARTER_MISSIONS) {
      const missionPath = `users/${user.uid}/missions/${seed.id}`;
      const missionRef = doc(db, 'users', user.uid, 'missions', seed.id);
      try {
        await setDoc(missionRef, {
          id: seed.id,
          ownerId: user.uid,
          title: clampString(seed.title, 240),
          companyOrPartner: clampString(seed.companyOrPartner, 200),
          jobUrl: clampString(seed.jobUrl, 600),
          tjm: clampString(seed.tjm, 100),
          location: clampString(seed.location, 140),
          remotePolicy: clampString(seed.remotePolicy, 140),
          stack: sanitizeStringArray(seed.stack, 25, 80),
          rawDescription: clampString(seed.rawDescription, 10000),
          fitScore: clampNumber(seed.fitScore, 0, 100, 80),
          fitSummary: clampString(seed.fitSummary, 2000),
          status: 'discovered' as MissionStatus,
          source: 'seeded' as const,
          telegramSentAt: null,
          lastTelegramReceipt: null,
          vpsDispatchReceipt: null,
          latestRevision: null,
          revisions: [],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, missionPath);
      }
    }
  }
}

export function subscribeUserProfile(
  uid: string,
  onData: (profile: MasterProfile | null) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const userPath = `users/${uid}`;
  const userRef = doc(db, 'users', uid);

  return onSnapshot(
    userRef,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const d = snap.data();
      onData({
        fullName: typeof d.fullName === 'string' ? d.fullName : '',
        title: typeof d.title === 'string' ? d.title : '',
        email: typeof d.email === 'string' ? d.email : '',
        phone: typeof d.phone === 'string' ? d.phone : '',
        location: typeof d.location === 'string' ? d.location : '',
        remotePreference: typeof d.remotePreference === 'string' ? d.remotePreference : '',
        targetTjm: typeof d.targetTjm === 'number' ? d.targetTjm : 680,
        minTjm: typeof d.minTjm === 'number' ? d.minTjm : 620,
        availability: typeof d.availability === 'string' ? d.availability : '',
        languages: typeof d.languages === 'string' ? d.languages : '',
        linkedinUrl: typeof d.linkedinUrl === 'string' ? d.linkedinUrl : '',
        summary: typeof d.summary === 'string' ? d.summary : '',
        preferredRoles: Array.isArray(d.preferredRoles) ? d.preferredRoles : [],
        skillGroups: Array.isArray(d.skillGroups) ? d.skillGroups : [],
        experiences: Array.isArray(d.experiences) ? d.experiences : [],
        certifications: Array.isArray(d.certifications) ? d.certifications : [],
        education: typeof d.education === 'string' ? d.education : '',
      });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, userPath);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export function subscribeUserMissions(
  uid: string,
  onData: (missions: Mission[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const listPath = `users/${uid}/missions`;
  const q = query(collection(db, 'users', uid, 'missions'), where('ownerId', '==', uid));

  return onSnapshot(
    q,
    (snapshot) => {
      const list: Mission[] = snapshot.docs.map((docSnap) => {
        const d = docSnap.data();
        const revisions = Array.isArray(d.revisions) ? (d.revisions as CvRevision[]) : [];
        const latestRevision =
          d.latestRevision && typeof d.latestRevision === 'object'
            ? (d.latestRevision as CvRevision)
            : revisions[revisions.length - 1] ?? null;

        return {
          id: typeof d.id === 'string' ? d.id : docSnap.id,
          title: typeof d.title === 'string' ? d.title : 'Untitled Mission',
          companyOrPartner: typeof d.companyOrPartner === 'string' ? d.companyOrPartner : 'Collective.work',
          jobUrl: typeof d.jobUrl === 'string' ? d.jobUrl : 'https://www.collective.work/en/jobs',
          tjm: typeof d.tjm === 'string' ? d.tjm : 'TJM to confirm',
          location: typeof d.location === 'string' ? d.location : 'France / Remote',
          remotePolicy: typeof d.remotePolicy === 'string' ? d.remotePolicy : 'Remote / Hybrid',
          stack: Array.isArray(d.stack) ? d.stack : [],
          rawDescription: typeof d.rawDescription === 'string' ? d.rawDescription : '',
          fitScore: typeof d.fitScore === 'number' ? d.fitScore : 80,
          fitSummary: typeof d.fitSummary === 'string' ? d.fitSummary : '',
          status: (d.status as MissionStatus) || 'discovered',
          source: (d.source as Mission['source']) || 'seeded',
          telegramSentAt: typeof d.telegramSentAt === 'string' ? d.telegramSentAt : null,
          lastTelegramReceipt:
            d.lastTelegramReceipt && typeof d.lastTelegramReceipt === 'object'
              ? (d.lastTelegramReceipt as TelegramReceipt)
              : null,
          vpsDispatchReceipt:
            d.vpsDispatchReceipt && typeof d.vpsDispatchReceipt === 'object'
              ? (d.vpsDispatchReceipt as DispatchReceipt)
              : null,
          createdAt: timestampToIso(d.createdAt),
          updatedAt: timestampToIso(d.updatedAt),
          latestRevision,
          revisions,
        };
      });

      list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, listPath);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function saveUserProfile(uid: string, profile: MasterProfile): Promise<MasterProfile> {
  const userPath = `users/${uid}`;
  const userRef = doc(db, 'users', uid);
  const sanitized = sanitizeProfileFields(profile);

  try {
    await updateDoc(userRef, {
      ...sanitized,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, userPath);
  }

  return sanitized;
}

export async function createUserMission(
  uid: string,
  draft: {
    id?: string;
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
    source: 'seeded' | 'collective_search' | 'url_import';
  }
): Promise<Mission> {
  const id = sanitizeMissionId(
    draft.id || `msn-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  );
  const missionPath = `users/${uid}/missions/${id}`;
  const missionRef = doc(db, 'users', uid, 'missions', id);

  const safeJobUrl = clampString(
    draft.jobUrl?.trim() || 'https://www.collective.work/en/jobs',
    600,
    'https://www.collective.work/en/jobs'
  );

  const docData = {
    id,
    ownerId: uid,
    title: clampString(draft.title?.trim() || 'Collective.work Data Engineering Mission', 240),
    companyOrPartner: clampString(draft.companyOrPartner ?? 'Collective.work', 200),
    jobUrl: safeJobUrl,
    tjm: clampString(draft.tjm ?? 'TJM to confirm', 100),
    location: clampString(draft.location ?? 'France / Remote', 140),
    remotePolicy: clampString(draft.remotePolicy ?? 'Remote / Hybrid', 140),
    stack: sanitizeStringArray(draft.stack, 25, 80),
    rawDescription: clampString(draft.rawDescription ?? '', 10000),
    fitScore: clampNumber(draft.fitScore, 0, 100, 80),
    fitSummary: clampString(draft.fitSummary ?? '', 2000),
    status: 'discovered' as MissionStatus,
    source: draft.source,
    telegramSentAt: null,
    lastTelegramReceipt: null,
    vpsDispatchReceipt: null,
    latestRevision: null,
    revisions: [],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(missionRef, docData);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, missionPath);
  }

  const nowIso = new Date().toISOString();
  return {
    id,
    title: docData.title,
    companyOrPartner: docData.companyOrPartner,
    jobUrl: docData.jobUrl,
    tjm: docData.tjm,
    location: docData.location,
    remotePolicy: docData.remotePolicy,
    stack: docData.stack,
    rawDescription: docData.rawDescription,
    fitScore: docData.fitScore,
    fitSummary: docData.fitSummary,
    status: 'discovered',
    source: draft.source,
    telegramSentAt: null,
    lastTelegramReceipt: null,
    vpsDispatchReceipt: null,
    latestRevision: null,
    revisions: [],
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function updateUserMissionRevision(
  uid: string,
  missionId: string,
  status: MissionStatus,
  latestRevision: CvRevision,
  revisions: CvRevision[]
): Promise<void> {
  const missionPath = `users/${uid}/missions/${missionId}`;
  const missionRef = doc(db, 'users', uid, 'missions', missionId);
  const boundedRevisions = stripUndefinedDeep(revisions.slice(-20));
  const cleanLatest = stripUndefinedDeep(latestRevision);

  try {
    await updateDoc(missionRef, {
      status,
      latestRevision: cleanLatest,
      revisions: boundedRevisions,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, missionPath);
  }
}

export async function updateUserMissionTelegramReceipt(
  uid: string,
  missionId: string,
  receipt: TelegramReceipt
): Promise<void> {
  const missionPath = `users/${uid}/missions/${missionId}`;
  const missionRef = doc(db, 'users', uid, 'missions', missionId);
  const cleanReceipt = stripUndefinedDeep(receipt);

  try {
    await updateDoc(missionRef, {
      telegramSentAt: clampString(receipt.sentAt || new Date().toISOString(), 64),
      lastTelegramReceipt: cleanReceipt,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, missionPath);
  }
}

export async function updateUserMissionValidation(
  uid: string,
  missionId: string,
  status: MissionStatus,
  dispatchReceipt?: DispatchReceipt | null
): Promise<void> {
  const missionPath = `users/${uid}/missions/${missionId}`;
  const missionRef = doc(db, 'users', uid, 'missions', missionId);

  const payload: Record<string, unknown> = {
    status,
    updatedAt: serverTimestamp(),
  };
  if (dispatchReceipt !== undefined) {
    payload.vpsDispatchReceipt = dispatchReceipt ? stripUndefinedDeep(dispatchReceipt) : null;
  }

  try {
    await updateDoc(missionRef, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, missionPath);
  }
}

export async function applyTelegramSyncPatch(
  uid: string,
  missionId: string,
  patch: {
    status?: MissionStatus;
    latestRevision?: CvRevision | null;
    revisions?: CvRevision[];
    telegramSentAt?: string | null;
    lastTelegramReceipt?: TelegramReceipt | null;
    vpsDispatchReceipt?: DispatchReceipt | null;
  }
): Promise<void> {
  const missionPath = `users/${uid}/missions/${missionId}`;
  const missionRef = doc(db, 'users', uid, 'missions', missionId);

  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (patch.status !== undefined) payload.status = patch.status;
  if (patch.latestRevision !== undefined) {
    payload.latestRevision = patch.latestRevision ? stripUndefinedDeep(patch.latestRevision) : null;
  }
  if (patch.revisions !== undefined) {
    payload.revisions = stripUndefinedDeep(patch.revisions.slice(-20));
  }
  if (patch.telegramSentAt !== undefined) {
    payload.telegramSentAt = patch.telegramSentAt ? clampString(patch.telegramSentAt, 64) : null;
  }
  if (patch.lastTelegramReceipt !== undefined) {
    payload.lastTelegramReceipt = patch.lastTelegramReceipt
      ? stripUndefinedDeep(patch.lastTelegramReceipt)
      : null;
  }
  if (patch.vpsDispatchReceipt !== undefined) {
    payload.vpsDispatchReceipt = patch.vpsDispatchReceipt
      ? stripUndefinedDeep(patch.vpsDispatchReceipt)
      : null;
  }

  try {
    await updateDoc(missionRef, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, missionPath);
  }
}

export async function deleteUserMission(uid: string, missionId: string): Promise<void> {
  const missionPath = `users/${uid}/missions/${missionId}`;
  const missionRef = doc(db, 'users', uid, 'missions', missionId);

  try {
    await deleteDoc(missionRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, missionPath);
  }
}
