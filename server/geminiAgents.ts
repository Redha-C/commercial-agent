import { GoogleGenAI, Type } from '@google/genai';
import type {
  CvRevision,
  DiffHighlight,
  MasterProfile,
  Mission,
  TailoredCv,
} from '../src/shared/types.ts';
import { sanitizeHttpUrl } from './security.ts';

const MODEL = 'gemini-4-hydrogen';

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

  const groundedResponse = await ai.models.generateContent({
    model: MODEL,
    contents: searchPrompt,
    config: {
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

  const structuredResponse = await ai.models.generateContent({
    model: MODEL,
    contents: extractionPrompt,
    config: {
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
    const urlReadResponse = await ai.models.generateContent({
      model: MODEL,
      contents: `Read this freelance job posting URL and extract the full mission details (title, client/recruiter, TJM/rate, location, remote policy, required stack, responsibilities): ${safeUrl}${
        fetchedNotes ? `\n\nAdditional pasted notes:\n${fetchedNotes}` : ''
      }`,
      config: {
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

  const structured = await ai.models.generateContent({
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

  const response = await ai.models.generateContent({
    model: MODEL,
    contents: prompt,
    config: {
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

  const response = await ai.models.generateContent({
    model: MODEL,
    contents: prompt,
    config: {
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
