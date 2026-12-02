export type MissionStatus =
  | 'discovered'
  | 'awaiting_validation'
  | 'revision_requested'
  | 'validated_applying'
  | 'applied'
  | 'skipped';

export interface ExperienceItem {
  id: string;
  role: string;
  client: string;
  period: string;
  location: string;
  stack: string[];
  bullets: string[];
}

export interface SkillGroup {
  category: string;
  items: string[];
}

export interface MasterProfile {
  fullName: string;
  title: string;
  email: string;
  phone: string;
  location: string;
  remotePreference: string;
  targetTjm: number;
  minTjm: number;
  availability: string;
  languages: string;
  linkedinUrl: string;
  summary: string;
  preferredRoles: string[];
  skillGroups: SkillGroup[];
  experiences: ExperienceItem[];
  certifications: string[];
  education: string;
}

export interface TailoredCvExperience {
  role: string;
  client: string;
  period: string;
  location: string;
  stack: string[];
  bullets: string[];
}

export interface TailoredCv {
  headline: string;
  summary: string;
  tjmFraming: string;
  availabilityLine: string;
  skillGroups: SkillGroup[];
  experiences: TailoredCvExperience[];
  certifications: string[];
  education: string;
}

export type DiffChangeType = 'emphasized' | 'refined' | 'reordered' | 'added';

export interface DiffHighlight {
  section: string;
  changeType: DiffChangeType;
  before: string;
  after: string;
  rationale: string;
}

export interface CvRevision {
  id: string;
  missionId: string;
  version: number;
  userFeedback: string | null;
  tailoredCv: TailoredCv;
  diffHighlights: DiffHighlight[];
  introPitch: string;
  createdAt: string;
}

export interface DispatchReceipt {
  mode: 'vps_worker' | 'bootstrap_handoff';
  environment: 'bootstrap' | 'staging' | 'production';
  dispatchedAt: string;
  workerStatus?: string;
  referenceId: string;
  message: string;
}

export interface TelegramReceipt {
  deliveryMode: 'telegram_bot' | 'preview_only';
  sentAt: string;
  reviewUrl: string;
  formattedMessage: string;
  statusMessage: string;
  telegramMessageId?: number;
}

export interface Mission {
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
  status: MissionStatus;
  source: 'seeded' | 'collective_search' | 'url_import';
  telegramSentAt: string | null;
  lastTelegramReceipt: TelegramReceipt | null;
  vpsDispatchReceipt: DispatchReceipt | null;
  createdAt: string;
  updatedAt: string;
  latestRevision: CvRevision | null;
  revisions: CvRevision[];
}

export interface AuditEvent {
  id: string;
  missionId: string | null;
  eventType: string;
  summary: string;
  createdAt: string;
}

export interface IntegrationStatus {
  geminiConfigured: boolean;
  telegramMode: 'telegram_bot' | 'preview_only';
  telegramWebhookEnabled: boolean;
  vpsWorkerConfigured: boolean;
  vpsEnvironment: 'bootstrap' | 'staging' | 'production';
  appBaseUrl: string;
}

export type VpsEnvironment = 'staging' | 'production';

export interface VpsBlueprintFile {
  path: string;
  language: string;
  description: string;
  content: string;
}
