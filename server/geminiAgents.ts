import { GoogleGenAI, ThinkingLevel, Type, type GenerateContentResponse } from '@google/genai';
import type {
  CvRevision,
  DiffHighlight,
  MasterProfile,
  Mission,
  TailoredCv,
} from '../src/shared/types.ts';
import { sanitizeHttpUrl } from './security.ts';

const MODEL = 'gemini-4-hydrogen';
const FALLBACK_MODEL = 'gemini-3.1-flash-lite';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please check your key in Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractReadableGeminiError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const parsed = JSON.parse(raw) as { error?: { message?: string; code?: number } };
    if (parsed?.error?.message) {
      return parsed.error.message;
    }
  } catch {
    // Not raw JSON
  }
  return raw;
}

function isTransientGeminiError(err: unknown): boolean {
  const text = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    text.includes('503') ||
    text.includes('unavailable') ||
    text.includes('high demand') ||
    text.includes('overloaded') ||
    text.includes('429') ||
    text.includes('resource_exhausted') ||
    text.includes('timeout') ||
    text.includes('econnreset')
  );
}

async function withAttemptTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Model request timeout')), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function generateWithRetry(
  ai: GoogleGenAI,
  params: Parameters<GoogleGenAI['models']['generateContent']>[0]
): Promise<GenerateContentResponse> {
  const attemptPlan =
    params.model === MODEL
      ? [
          { model: MODEL, timeoutMs: 22_000 },
          { model: FALLBACK_MODEL, timeoutMs: 35_000 },
        ]
      : [{ model: params.model, timeoutMs: 35_000 }];

  let lastErr: unknown;
  for (let i = 0; i < attemptPlan.length; i++) {
    const step = attemptPlan[i];
    try {
      return await withAttemptTimeout(
        ai.models.generateContent({
          ...params,
          model: step.model,
        }),
        step.timeoutMs
      );
    } catch (err) {
      lastErr = err;
      if (i < attemptPlan.length - 1 && isTransientGeminiError(err)) {
        continue;
      }
      throw new Error(extractReadableGeminiError(err));
    }
  }
  throw new Error(extractReadableGeminiError(lastErr));
}

export interface DiscoveredMissionDraft {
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

const TAILORED_PACKAGE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    tailoredCv: {
      type: Type.OBJECT,
      properties: {
        headline: { type: Type.STRING },
        summary: { type: Type.STRING },
        tjmFraming: { type: Type.STRING },
        availabilityLine: { type: Type.STRING },
        skillGroups: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              category: { type: Type.STRING },
              items: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['category', 'items'],
          },
        },
        experiences: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              role: { type: Type.STRING },
              client: { type: Type.STRING },
              period: { type: Type.STRING },
              location: { type: Type.STRING },
              stack: { type: Type.ARRAY, items: { type: Type.STRING } },
              bullets: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['role', 'client', 'period', 'location', 'stack', 'bullets'],
          },
        },
        certifications: { type: Type.ARRAY, items: { type: Type.STRING } },
        education: { type: Type.STRING },
      },
      required: [
        'headline',
        'summary',
        'tjmFraming',
        'availabilityLine',
        'skillGroups',
        'experiences',
        'certifications',
        'education',
      ],
    },
    diffHighlights: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          section: { type: Type.STRING },
          changeType: {
            type: Type.STRING,
            description: 'One of: emphasized, refined, reordered, added',
          },
          before: { type: Type.STRING },
          after: { type: Type.STRING },
          rationale: { type: Type.STRING },
        },
        required: ['section', 'changeType', 'before', 'after', 'rationale'],
      },
    },
    introPitch: {
      type: Type.STRING,
      description: 'Concise, authentic application message tailored to the mission language (French or English).',
    },
  },
  required: ['tailoredCv', 'diffHighlights', 'introPitch'],
};

const MISSION_LIST_SCHEMA = {
  type: Type.ARRAY,
  items: {
    type: Type.OBJECT,
    properties: {
      title: { type: Type.STRING },
      companyOrPartner: { type: Type.STRING },
      jobUrl: { type: Type.STRING },
      tjm: { type: Type.STRING },
      location: { type: Type.STRING },
      remotePolicy: { type: Type.STRING },
      stack: { type: Type.ARRAY, items: { type: Type.STRING } },
      rawDescription: { type: Type.STRING },
      fitScore: { type: Type.INTEGER },
      fitSummary: { type: Type.STRING },
    },
    required: [
      'title',
      'companyOrPartner',
      'jobUrl',
      'tjm',
      'location',
      'remotePolicy',
      'stack',
      'rawDescription',
      'fitScore',
      'fitSummary',
    ],
  },
};

const SINGLE_MISSION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    companyOrPartner: { type: Type.STRING },
    jobUrl: { type: Type.STRING },
    tjm: { type: Type.STRING },
    location: { type: Type.STRING },
    remotePolicy: { type: Type.STRING },
    stack: { type: Type.ARRAY, items: { type: Type.STRING } },
    rawDescription: { type: Type.STRING },
    fitScore: { type: Type.INTEGER },
    fitSummary: { type: Type.STRING },
  },
  required: [
    'title',
    'companyOrPartner',
    'jobUrl',
    'tjm',
    'location',
    'remotePolicy',
    'stack',
    'rawDescription',
    'fitScore',
    'fitSummary',
  ],
};

export async function discoverCollectiveMissions(
  searchFocus: string,
  profile: MasterProfile
): Promise<{ missions: DiscoveredMissionDraft[]; sources: Array<{ title: string; uri: string }> }> {
  const ai = getGeminiClient();

  const searchPrompt = [
    `Search collective.work for active or recent freelance Data Engineer missions matching: "${searchFocus || 'Senior Data Engineer Python AWS GCP dbt Spark'}".`,
    `Target freelancer stack: ${profile.skillGroups.flatMap((g) => g.items).slice(0, 14).join(', ')}.`,
    `Target daily rate (TJM): around ${profile.targetTjm} EUR/day (min ${profile.minTjm} EUR/day). Location preference: ${profile.remotePreference}.`,
    `Find 3 to 5 specific freelance missions from collective.work (or collective.work partner listings) with exact titles, daily rate/TJM if mentioned, location/remote policy, required technical stack, mission summary, and the exact URL.`,
  ].join('\n');

  const groundedResponse = await generateWithRetry(ai, {
    model: MODEL,
    contents: searchPrompt,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      tools: [{ googleSearch: {} }],
      systemInstruction:
        'You are a commercial mission scout for a Senior Freelance Data Engineer in France/Europe. Prioritize real listings found on collective.work and report exact details grounded in search results.',
    },
  });

  const groundingChunks = groundedResponse.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const verifiedSources: Array<{ title: string; uri: string }> = [];
  for (const chunk of groundingChunks) {
    const uri = chunk.web?.uri ? sanitizeHttpUrl(chunk.web.uri) : null;
    if (uri) {
      verifiedSources.push({
        title: chunk.web?.title || 'Collective.work listing',
        uri,
      });
    }
  }

  const extractionPrompt = [
    `Convert the grounded research below into a clean JSON array of 3 to 4 distinct freelance Data Engineering missions tailored to this candidate profile.`,
    `RULES:`,
    `- Prefer verified URLs from the grounded sources list below (prioritizing collective.work URLs). If no specific job page URL was returned, use "https://www.collective.work/en/jobs". Never invent fake slugs.`,
    `- Score fitScore (0-100) honestly against the freelancer profile.`,
    `- Keep rawDescription concrete (3-5 sentences covering stack, deliverables, and context).`,
    ``,
    `FREELANCER PROFILE:`,
    JSON.stringify({
      title: profile.title,
      targetTjm: profile.targetTjm,
      minTjm: profile.minTjm,
      remotePreference: profile.remotePreference,
      skills: profile.skillGroups,
    }),
    ``,
    `VERIFIED GROUNDING SOURCES:`,
    JSON.stringify(verifiedSources),
    ``,
    `GROUNDED SEARCH NOTES:`,
    groundedResponse.text ?? 'No search notes returned.',
  ].join('\n');

  const structuredResponse = await generateWithRetry(ai, {
    model: MODEL,
    contents: extractionPrompt,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: MISSION_LIST_SCHEMA,
    },
  });

  const parsed = JSON.parse((structuredResponse.text ?? '[]').trim()) as DiscoveredMissionDraft[];
  const sanitized = parsed.map((m) => ({
    ...m,
    jobUrl: sanitizeHttpUrl(m.jobUrl) ?? 'https://www.collective.work/en/jobs',
    stack: Array.isArray(m.stack) ? m.stack.slice(0, 10) : [],
    fitScore: Math.max(0, Math.min(100, Math.round(Number(m.fitScore) || 75))),
  }));

  return { missions: sanitized, sources: verifiedSources };
}

export async function importMissionFromUrlOrBrief(
  input: { url?: string; brief?: string },
  profile: MasterProfile
): Promise<DiscoveredMissionDraft> {
  const ai = getGeminiClient();
  const safeUrl = input.url ? sanitizeHttpUrl(input.url) : null;
  let fetchedNotes = input.brief?.trim() ?? '';

  if (safeUrl) {
    const urlReadResponse = await generateWithRetry(ai, {
      model: MODEL,
      contents: `Read this freelance job posting URL and extract the full mission details (title, client/recruiter, TJM/rate, location, remote policy, required stack, responsibilities): ${safeUrl}${
        fetchedNotes ? `\n\nAdditional pasted notes:\n${fetchedNotes}` : ''
      }`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        tools: [{ urlContext: {} }],
      },
    });
    if (urlReadResponse.text) {
      fetchedNotes = `${urlReadResponse.text}\n\n${fetchedNotes}`.trim();
    }
  }

  if (!fetchedNotes) {
    throw new Error('Provide either a valid mission URL or a pasted mission brief.');
  }

  const structured = await generateWithRetry(ai, {
    model: MODEL,
    contents: [
      `Extract one structured freelance Data Engineering mission object and evaluate candidate fit against the Master Profile.`,
      `Preserve jobUrl as "${safeUrl ?? 'https://www.collective.work/en/jobs'}".`,
      ``,
      `MASTER PROFILE:`,
      JSON.stringify({
        title: profile.title,
        targetTjm: profile.targetTjm,
        minTjm: profile.minTjm,
        remotePreference: profile.remotePreference,
        skills: profile.skillGroups,
      }),
      ``,
      `MISSION SOURCE CONTENT:`,
      fetchedNotes,
    ].join('\n'),
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: SINGLE_MISSION_SCHEMA,
    },
  });

  const parsed = JSON.parse((structured.text ?? '{}').trim()) as DiscoveredMissionDraft;
  return {
    ...parsed,
    jobUrl: safeUrl ?? sanitizeHttpUrl(parsed.jobUrl) ?? 'https://www.collective.work/en/jobs',
    stack: Array.isArray(parsed.stack) ? parsed.stack.slice(0, 12) : [],
    fitScore: Math.max(0, Math.min(100, Math.round(Number(parsed.fitScore) || 80))),
  };
}

export async function tailorCvForMission(
  mission: Mission,
  profile: MasterProfile
): Promise<{
  tailoredCv: TailoredCv;
  diffHighlights: DiffHighlight[];
  introPitch: string;
}> {
  const ai = getGeminiClient();

  const prompt = [
    `You are an elite commercial agent for a Senior Freelance Data Engineer applying on Collective.work.`,
    `Task: Produce a tailored ATS-ready CV, an explicit diff highlights log comparing changes against the Master Profile, and a custom intro pitch for the specific mission below.`,
    ``,
    `STRICT INTEGRITY RULES:`,
    `- NEVER invent employers, dates, certifications, or metrics that do not exist in the Master Profile.`,
    `- DO sharpen phrasing, reorder skill categories and bullet points so the mission's exact cloud/data stack appears first, and frame TJM/availability clearly.`,
    `- diffHighlights must contain 3 to 5 concrete, auditable items comparing "before" (Master Profile baseline) vs "after" (Tailored CV) with a clear rationale.`,
    `- Write introPitch in the same language as the job posting (French if French terms/TJM/Paris mission, English if English posting), 3 short paragraphs, direct senior-to-client tone—no generic corporate fluff.`,
    ``,
    `MASTER PROFILE:`,
    JSON.stringify(profile),
    ``,
    `TARGET COLLECTIVE.WORK MISSION:`,
    JSON.stringify({
      title: mission.title,
      companyOrPartner: mission.companyOrPartner,
      tjm: mission.tjm,
      location: mission.location,
      remotePolicy: mission.remotePolicy,
      stack: mission.stack,
      rawDescription: mission.rawDescription,
    }),
  ].join('\n');

  const response = await generateWithRetry(ai, {
    model: MODEL,
    contents: prompt,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: TAILORED_PACKAGE_SCHEMA,
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    tailoredCv: TailoredCv;
    diffHighlights: DiffHighlight[];
    introPitch: string;
  };

  return {
    tailoredCv: parsed.tailoredCv,
    diffHighlights: normalizeDiffs(parsed.diffHighlights),
    introPitch: parsed.introPitch,
  };
}

export async function reviseCvForMission(
  mission: Mission,
  profile: MasterProfile,
  currentRevision: CvRevision,
  userFeedback: string
): Promise<{
  tailoredCv: TailoredCv;
  diffHighlights: DiffHighlight[];
  introPitch: string;
}> {
  const ai = getGeminiClient();

  const prompt = [
    `The freelancer reviewed CV v${currentRevision.version} on their phone and requested specific corrections before clicking "Validate before applying".`,
    `Apply every requested correction accurately while preserving strict factual fidelity to the Master Profile (never fabricate employers or fake credentials).`,
    `Update diffHighlights to clearly document what changed in this new revision (both vs. Master Profile and per user correction), and update introPitch if relevant (e.g. TJM adjustment, highlighted project, tone/language).`,
    ``,
    `USER CORRECTION INSTRUCTIONS:`,
    userFeedback,
    ``,
    `CURRENT CV REVISION (v${currentRevision.version}):`,
    JSON.stringify({
      tailoredCv: currentRevision.tailoredCv,
      introPitch: currentRevision.introPitch,
    }),
    ``,
    `MASTER PROFILE (FACTUAL SOURCE OF TRUTH):`,
    JSON.stringify(profile),
    ``,
    `TARGET MISSION:`,
    JSON.stringify({
      title: mission.title,
      companyOrPartner: mission.companyOrPartner,
      tjm: mission.tjm,
      location: mission.location,
      stack: mission.stack,
      rawDescription: mission.rawDescription,
    }),
  ].join('\n');

  const response = await generateWithRetry(ai, {
    model: MODEL,
    contents: prompt,
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: TAILORED_PACKAGE_SCHEMA,
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as {
    tailoredCv: TailoredCv;
    diffHighlights: DiffHighlight[];
    introPitch: string;
  };

  return {
    tailoredCv: parsed.tailoredCv,
    diffHighlights: normalizeDiffs(parsed.diffHighlights),
    introPitch: parsed.introPitch,
  };
}

function normalizeDiffs(diffs: DiffHighlight[] | undefined): DiffHighlight[] {
  if (!Array.isArray(diffs)) return [];
  const allowed = new Set(['emphasized', 'refined', 'reordered', 'added']);
  return diffs.map((d) => ({
    section: d.section || 'Profile Alignment',
    changeType: allowed.has(d.changeType) ? d.changeType : 'refined',
    before: d.before || '',
    after: d.after || '',
    rationale: d.rationale || '',
  }));
}

const MASTER_PROFILE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    fullName: { type: Type.STRING },
    title: { type: Type.STRING },
    email: { type: Type.STRING },
    phone: { type: Type.STRING },
    location: { type: Type.STRING },
    remotePreference: { type: Type.STRING },
    targetTjm: { type: Type.INTEGER },
    minTjm: { type: Type.INTEGER },
    availability: { type: Type.STRING },
    languages: { type: Type.STRING },
    linkedinUrl: { type: Type.STRING },
    summary: { type: Type.STRING },
    preferredRoles: { type: Type.ARRAY, items: { type: Type.STRING } },
    skillGroups: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          category: { type: Type.STRING },
          items: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['category', 'items'],
      },
    },
    experiences: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          role: { type: Type.STRING },
          client: { type: Type.STRING },
          period: { type: Type.STRING },
          location: { type: Type.STRING },
          stack: { type: Type.ARRAY, items: { type: Type.STRING } },
          bullets: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: ['role', 'client', 'period', 'location', 'stack', 'bullets'],
      },
    },
    certifications: { type: Type.ARRAY, items: { type: Type.STRING } },
    education: { type: Type.STRING },
  },
  required: [
    'fullName',
    'title',
    'email',
    'phone',
    'location',
    'remotePreference',
    'targetTjm',
    'minTjm',
    'availability',
    'languages',
    'linkedinUrl',
    'summary',
    'preferredRoles',
    'skillGroups',
    'experiences',
    'certifications',
    'education',
  ],
};

export async function extractMasterProfileFromCv(
  input: { fileBase64?: string; mimeType?: string; rawText?: string },
  existing: MasterProfile
): Promise<MasterProfile> {
  const ai = getGeminiClient();

  const instructionText = [
    `Extract a complete, structured Senior Freelance Data Engineer Master Profile from the provided CV.`,
    `RULES:`,
    `- Extract every real detail faithfully from the CV: full name, headline/title, email, phone, location, languages, LinkedIn URL, executive summary, categorized technical skill groups (3-5 clean categories), ALL work/freelance missions in reverse chronological order with concrete achievement bullets and tech stack, certifications, and education.`,
    `- Never invent employers, dates, certifications, or metrics not present in the CV.`,
    `- If TJM (daily rate in EUR), availability, or remote preference are not explicitly stated in the CV, preserve these defaults: targetTjm=${existing.targetTjm}, minTjm=${existing.minTjm}, availability="${existing.availability}", remotePreference="${existing.remotePreference}".`,
    `- Keep the language natural and crisp (preserve technical terms accurately).`,
  ].join('\n');

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

  if (input.fileBase64 && input.mimeType === 'application/pdf') {
    parts.push({
      inlineData: {
        mimeType: 'application/pdf',
        data: input.fileBase64,
      },
    });
    parts.push({ text: instructionText });
  } else {
    const cvText =
      input.rawText?.trim() ||
      (input.fileBase64 ? Buffer.from(input.fileBase64, 'base64').toString('utf-8').trim() : '');
    if (!cvText) {
      throw new Error('CV content is empty.');
    }
    parts.push({
      text: `${instructionText}\n\nCV CONTENT:\n${cvText.slice(0, 80_000)}`,
    });
  }

  const response = await generateWithRetry(ai, {
    model: MODEL,
    contents: { parts },
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: MASTER_PROFILE_SCHEMA,
    },
  });

  const parsed = JSON.parse((response.text ?? '{}').trim()) as Omit<MasterProfile, 'experiences'> & {
    experiences: Array<{
      role: string;
      client: string;
      period: string;
      location: string;
      stack: string[];
      bullets: string[];
    }>;
  };

  const targetTjm =
    Number.isFinite(Number(parsed.targetTjm)) && Number(parsed.targetTjm) >= 200
      ? Math.round(Number(parsed.targetTjm))
      : existing.targetTjm;
  const minTjm =
    Number.isFinite(Number(parsed.minTjm)) && Number(parsed.minTjm) >= 200
      ? Math.round(Number(parsed.minTjm))
      : existing.minTjm;

  return {
    fullName: (parsed.fullName || existing.fullName).trim(),
    title: (parsed.title || existing.title).trim(),
    email: (parsed.email || '').trim(),
    phone: (parsed.phone || '').trim(),
    location: (parsed.location || existing.location).trim(),
    remotePreference: (parsed.remotePreference || existing.remotePreference).trim(),
    targetTjm,
    minTjm,
    availability: (parsed.availability || existing.availability).trim(),
    languages: (parsed.languages || existing.languages).trim(),
    linkedinUrl: parsed.linkedinUrl ? sanitizeHttpUrl(parsed.linkedinUrl) ?? '' : '',
    summary: (parsed.summary || '').trim(),
    preferredRoles:
      Array.isArray(parsed.preferredRoles) && parsed.preferredRoles.length > 0
        ? parsed.preferredRoles
        : existing.preferredRoles,
    skillGroups:
      Array.isArray(parsed.skillGroups) && parsed.skillGroups.length > 0
        ? parsed.skillGroups
        : existing.skillGroups,
    experiences: Array.isArray(parsed.experiences)
      ? parsed.experiences.map((exp, idx) => ({
          id: `exp-import-${idx + 1}`,
          role: exp.role || '',
          client: exp.client || '',
          period: exp.period || '',
          location: exp.location || '',
          stack: Array.isArray(exp.stack) ? exp.stack : [],
          bullets: Array.isArray(exp.bullets) ? exp.bullets : [],
        }))
      : [],
    certifications: Array.isArray(parsed.certifications) ? parsed.certifications : [],
    education: (parsed.education || '').trim(),
  };
}
