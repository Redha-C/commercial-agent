import type {
  AuditEvent,
  DispatchReceipt,
  IntegrationStatus,
  MasterProfile,
  Mission,
  TelegramReceipt,
} from '../shared/types';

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

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(init?.headers ?? {}),
    },
  });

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
      payload && typeof payload === 'object' && 'error' in payload && typeof (payload as { error?: unknown }).error === 'string'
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

export async function fetchProfile(): Promise<MasterProfile> {
  return requestJson('/api/profile');
}

export async function updateProfile(profile: MasterProfile): Promise<MasterProfile> {
  return requestJson('/api/profile', {
    method: 'PUT',
    body: JSON.stringify(profile),
  });
}

export async function importProfileFromCv(input: {
  fileBase64?: string;
  mimeType?: string;
  rawText?: string;
}): Promise<{ profile: MasterProfile }> {
  return requestJson('/api/profile/import-cv', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function fetchMissions(): Promise<{ missions: Mission[]; auditEvents: AuditEvent[] }> {
  return requestJson('/api/missions');
}

export async function discoverMissions(query: string): Promise<{
  created: Mission[];
  sources: Array<{ title: string; uri: string }>;
  missions: Mission[];
}> {
  return requestJson('/api/missions/discover', {
    method: 'POST',
    body: JSON.stringify({ query }),
  });
}

export async function importMission(input: { url?: string; brief?: string }): Promise<{
  mission: Mission;
  missions: Mission[];
}> {
  return requestJson('/api/missions/import', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function tailorMissionCv(missionId: string): Promise<Mission> {
  return requestJson(`/api/missions/${encodeURIComponent(missionId)}/tailor`, {
    method: 'POST',
  });
}

export async function reviseMissionCv(missionId: string, feedback: string): Promise<Mission> {
  return requestJson(`/api/missions/${encodeURIComponent(missionId)}/revise`, {
    method: 'POST',
    body: JSON.stringify({ feedback }),
  });
}

export async function sendTelegramAlert(
  missionId: string
): Promise<{ mission: Mission; receipt: TelegramReceipt }> {
  return requestJson(`/api/missions/${encodeURIComponent(missionId)}/telegram-alert`, {
    method: 'POST',
  });
}

export async function validateAndApplyMission(
  missionId: string
): Promise<{ mission: Mission; receipt: DispatchReceipt }> {
  return requestJson(`/api/missions/${encodeURIComponent(missionId)}/validate`, {
    method: 'POST',
  });
}

export async function skipMission(missionId: string): Promise<Mission> {
  return requestJson(`/api/missions/${encodeURIComponent(missionId)}/skip`, {
    method: 'POST',
  });
}

export async function removeMission(missionId: string): Promise<{ ok: boolean }> {
  return requestJson(`/api/missions/${encodeURIComponent(missionId)}`, {
    method: 'DELETE',
  });
}
