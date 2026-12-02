import type {
  CvRevision,
  DispatchReceipt,
  IntegrationStatus,
  MasterProfile,
  Mission,
  MissionStatus,
  TelegramReceipt,
} from '../shared/types';

export interface MissionDraftInput {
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

export interface PendingTelegramUpdate {
  missionId: string;
  updatedAt: string;
  status?: MissionStatus;
  latestRevision?: CvRevision | null;
  revisions?: CvRevision[];
  telegramSentAt?: string | null;
  lastTelegramReceipt?: TelegramReceipt | null;
  vpsDispatchReceipt?: DispatchReceipt | null;
}

export function safeExternalHref(raw: string | null | undefined): string {
  if (!raw) return 'https://www.collective.work/en/jobs';
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // Fallback to safe Collective.work jobs portal
  }
  return 'https://www.collective.work/en/jobs';
}

async function requestJson<T>(url: string, init?: RequestInit, timeoutMs = 65_000): Promise<T> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(init?.headers ?? {}),
      },
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('The AI request timed out after 65 seconds. Please click again to retry.');
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }

  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      if (!response.ok) {
        throw new Error(`Request failed (${response.status})`);
      }
      throw new Error('Server returned an unexpected non-JSON response. Please retry.');
    }
  }

  if (!response.ok) {
    const errMsg =
      payload &&
      typeof payload === 'object' &&
      'error' in payload &&
      typeof (payload as { error?: unknown }).error === 'string'
        ? (payload as { error: string }).error
        : `Request failed (${response.status})`;
    throw new Error(errMsg);
  }

  if (payload === null) {
    throw new Error('Server returned an empty response.');
  }

  return payload as T;
}

export async function fetchStatus(): Promise<{ ok: boolean; integrations: IntegrationStatus }> {
  return requestJson('/api/status');
}

export async function importProfileFromCv(
  input: {
    fileBase64?: string;
    mimeType?: string;
    rawText?: string;
  },
  currentProfile?: MasterProfile
): Promise<{ profile: MasterProfile }> {
  return requestJson('/api/profile/import-cv', {
    method: 'POST',
    body: JSON.stringify({ ...input, profile: currentProfile }),
  });
}

export async function discoverMissions(
  query: string,
  profile: MasterProfile
): Promise<{
  drafts: MissionDraftInput[];
  sources: Array<{ title: string; uri: string }>;
}> {
  return requestJson('/api/missions/discover', {
    method: 'POST',
    body: JSON.stringify({ query, profile }),
  });
}

export async function importMission(
  input: { url?: string; brief?: string },
  profile: MasterProfile
): Promise<{ draft: MissionDraftInput }> {
  return requestJson('/api/missions/import', {
    method: 'POST',
    body: JSON.stringify({ ...input, profile }),
  });
}

export async function tailorMissionCv(
  mission: Mission,
  profile: MasterProfile
): Promise<{ mission: Mission; revision: CvRevision }> {
  return requestJson(`/api/missions/${encodeURIComponent(mission.id)}/tailor`, {
    method: 'POST',
    body: JSON.stringify({ mission, profile }),
  });
}

export async function reviseMissionCv(
  mission: Mission,
  profile: MasterProfile,
  feedback: string
): Promise<{ mission: Mission; revision: CvRevision }> {
  return requestJson(`/api/missions/${encodeURIComponent(mission.id)}/revise`, {
    method: 'POST',
    body: JSON.stringify({ mission, profile, feedback }),
  });
}

export async function sendTelegramAlert(
  mission: Mission,
  profile: MasterProfile
): Promise<{ mission: Mission; receipt: TelegramReceipt }> {
  return requestJson(`/api/missions/${encodeURIComponent(mission.id)}/telegram-alert`, {
    method: 'POST',
    body: JSON.stringify({ mission, profile }),
  });
}

export async function validateAndApplyMission(
  mission: Mission,
  profile: MasterProfile
): Promise<{ mission: Mission; receipt: DispatchReceipt; nextStatus: MissionStatus }> {
  return requestJson(`/api/missions/${encodeURIComponent(mission.id)}/validate`, {
    method: 'POST',
    body: JSON.stringify({ mission, profile }),
  });
}

export async function fetchPendingTelegramUpdates(): Promise<{ updates: PendingTelegramUpdate[] }> {
  return requestJson('/api/telegram/pending-updates');
}

export async function ackPendingTelegramUpdates(missionIds: string[]): Promise<{ ok: boolean }> {
  return requestJson('/api/telegram/pending-updates/ack', {
    method: 'POST',
    body: JSON.stringify({ missionIds }),
  });
}
