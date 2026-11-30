import { useEffect, useState } from 'react';
import { Check, Copy, Download, FileText, GitCompare, MessageSquareText } from 'lucide-react';
import type { CvRevision, MasterProfile, Mission } from '../shared/types';
import { downloadTailoredCvPdf } from '../utils/pdfExporter';

interface CvStudioViewProps {
  mission: Mission;
  profile: MasterProfile;
  compact?: boolean;
}

type StudioTab = 'cv' | 'diff' | 'pitch';

const CHANGE_LABEL: Record<string, string> = {
  emphasized: 'Emphasized',
  refined: 'Refined',
  reordered: 'Reordered',
  added: 'Added',
};

export function CvStudioView({ mission, profile, compact = false }: CvStudioViewProps) {
  const [activeTab, setActiveTab] = useState<StudioTab>('cv');
  const [selectedVersion, setSelectedVersion] = useState<number | null>(null);
  const [copiedPitch, setCopiedPitch] = useState(false);

  useEffect(() => {
    setSelectedVersion(null);
  }, [mission.id, mission.latestRevision?.version]);

  const revisions = mission.revisions ?? [];
  const activeRevision: CvRevision | null =
    (selectedVersion !== null
      ? revisions.find((r) => r.version === selectedVersion)
      : mission.latestRevision) ?? mission.latestRevision;

  if (!activeRevision) {
    return null;
  }

  const { tailoredCv, diffHighlights, introPitch } = activeRevision;

  const handleCopyPitch = async () => {
    try {
      await navigator.clipboard.writeText(introPitch);
      setCopiedPitch(true);
      setTimeout(() => setCopiedPitch(false), 1800);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  const handleDownloadPdf = () => {
    downloadTailoredCvPdf(profile, mission, tailoredCv, activeRevision.version);
  };

  return (
    <div className="space-y-4">
      {/* Studio Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] pb-3">
        <div className="flex items-center gap-1 rounded-lg bg-[#F1F5F9] p-1">
          <button
            type="button"
            onClick={() => setActiveTab('cv')}
            className={`inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium ${
              activeTab === 'cv'
                ? 'bg-white text-[#0F172A] shadow-xs'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <FileText className="h-3.5 w-3.5" aria-hidden="true" />
            Proposed CV
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('diff')}
            className={`inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium ${
              activeTab === 'diff'
                ? 'bg-white text-[#0F172A] shadow-xs'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <GitCompare className="h-3.5 w-3.5" aria-hidden="true" />
            Diff Highlights ({diffHighlights.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('pitch')}
            className={`inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium ${
              activeTab === 'pitch'
                ? 'bg-white text-[#0F172A] shadow-xs'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
            Intro Pitch
          </button>
        </div>

        <div className="flex items-center gap-3">
          {revisions.length > 1 && (
            <label className="flex items-center gap-2 text-xs text-[#64748B]">
              <span>Revision</span>
              <select
                value={activeRevision.version}
                onChange={(e) => setSelectedVersion(Number(e.target.value))}
                className="rounded-md border border-[#E2E8F0] bg-white px-2 py-1 font-mono text-xs text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none"
              >
                {revisions.map((rev) => (
                  <option key={rev.id} value={rev.version}>
                    v{rev.version}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            type="button"
            onClick={handleDownloadPdf}
            className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC]"
          >
            <Download className="h-3.5 w-3.5 text-[#1D4ED8]" aria-hidden="true" />
            Download ATS PDF
          </button>
        </div>
      </div>

      {/* Revision feedback notice if this version came from user corrections */}
      {activeRevision.userFeedback && (
        <div className="flex flex-wrap items-baseline gap-2 border-b border-[#E2E8F0] pb-3 text-xs text-[#475569]">
          <span className="font-mono font-medium text-[#0369A1]">v{activeRevision.version} correction applied</span>
          <span aria-hidden="true">·</span>
          <span>“{activeRevision.userFeedback}”</span>
        </div>
      )}

      {/* TAB 1: Proposed ATS CV Document */}
      {activeTab === 'cv' && (
        <article
          className={`rounded-xl border border-[#E2E8F0] bg-white ${
            compact ? 'p-4 sm:p-5' : 'p-6 sm:p-8'
          }`}
        >
          {/* CV Header */}
          <header className="border-b border-[#E2E8F0] pb-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-lg font-bold tracking-tight text-[#0F172A]">{profile.fullName}</h3>
              <span className="font-mono text-xs text-[#64748B] tabular-nums">
                CV v{activeRevision.version}
              </span>
            </div>
            <p className="mt-1 text-sm font-semibold text-[#1D4ED8]">{tailoredCv.headline}</p>
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#64748B]">
              <span>{profile.location}</span>
              <span aria-hidden="true">·</span>
              <span>{profile.email}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{profile.phone}</span>
              <span aria-hidden="true">·</span>
              <span>{profile.languages}</span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-[#0F172A]">
              <span>{tailoredCv.availabilityLine}</span>
              <span className="text-[#94A3B8]" aria-hidden="true">
                ·
              </span>
              <span className="font-mono tabular-nums">{tailoredCv.tjmFraming}</span>
            </div>
          </header>

          {/* Executive Summary */}
          <section className="mt-5">
            <h4 className="text-xs font-semibold tracking-wide text-[#64748B]">Executive Summary</h4>
            <p className="mt-1.5 text-sm leading-relaxed text-[#334155]">{tailoredCv.summary}</p>
          </section>

          {/* Technical Stack */}
          <section className="mt-5 border-t border-[#F1F5F9] pt-4">
            <h4 className="text-xs font-semibold tracking-wide text-[#64748B]">Technical Stack</h4>
            <div className="mt-2.5 space-y-2">
              {tailoredCv.skillGroups.map((group) => (
                <div key={group.category} className="text-sm leading-relaxed">
                  <span className="font-semibold text-[#0F172A]">{group.category}: </span>
                  <span className="text-[#475569]">{group.items.join(' · ')}</span>
                </div>
              ))}
            </div>
          </section>

          {/* Selected Experiences */}
          <section className="mt-5 border-t border-[#F1F5F9] pt-4">
            <h4 className="text-xs font-semibold tracking-wide text-[#64748B]">
              Selected Data Engineering Missions
            </h4>
            <div className="mt-3 space-y-5">
              {tailoredCv.experiences.map((exp, idx) => (
                <div
                  key={`${exp.client}-${idx}`}
                  className={idx > 0 ? 'border-t border-[#F1F5F9] pt-4' : ''}
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h5 className="text-sm font-semibold text-[#0F172A]">{exp.role}</h5>
                    <span className="font-mono text-xs text-[#64748B] tabular-nums">
                      {exp.period} · {exp.location}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs font-medium text-[#475569]">{exp.client}</p>
                  {exp.stack?.length > 0 && (
                    <p className="mt-1 font-mono text-[11px] text-[#64748B]">
                      {exp.stack.join(' · ')}
                    </p>
                  )}
                  <ul className="mt-2.5 space-y-1.5 text-sm leading-relaxed text-[#334155]">
                    {exp.bullets.map((bullet, bIdx) => (
                      <li key={bIdx} className="flex gap-2.5">
                        <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-[#64748B]" aria-hidden="true" />
                        <span>{bullet}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>

          {/* Certifications & Education */}
          <section className="mt-5 grid gap-4 border-t border-[#F1F5F9] pt-4 sm:grid-cols-2">
            <div>
              <h4 className="text-xs font-semibold tracking-wide text-[#64748B]">Certifications</h4>
              <ul className="mt-2 space-y-1 text-xs leading-relaxed text-[#334155]">
                {tailoredCv.certifications.map((cert, i) => (
                  <li key={i}>{cert}</li>
                ))}
              </ul>
            </div>
            <div>
              <h4 className="text-xs font-semibold tracking-wide text-[#64748B]">Education</h4>
              <p className="mt-2 text-xs leading-relaxed text-[#334155]">{tailoredCv.education}</p>
            </div>
          </section>
        </article>
      )}

      {/* TAB 2: Diff Highlights vs Master Profile */}
      {activeTab === 'diff' && (
        <div className="divide-y divide-[#E2E8F0] rounded-xl border border-[#E2E8F0] bg-white">
          {diffHighlights.length === 0 ? (
            <p className="p-6 text-sm text-[#64748B]">
              No structural differences recorded for this CV revision.
            </p>
          ) : (
            diffHighlights.map((diff, index) => (
              <div key={`${diff.section}-${index}`} className="p-4 sm:p-5">
                <div className="flex flex-wrap items-baseline gap-2">
                  <h4 className="text-sm font-semibold text-[#0F172A]">{diff.section}</h4>
                  <span className="text-[#CBD5E1]" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-mono text-xs font-medium text-[#1D4ED8]">
                    {CHANGE_LABEL[diff.changeType] ?? diff.changeType}
                  </span>
                </div>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <div className="rounded-lg bg-[#F8FAFC] p-3">
                    <div className="text-[11px] font-medium text-[#64748B]">Master Profile Baseline</div>
                    <p className="mt-1 text-xs leading-relaxed text-[#475569]">{diff.before}</p>
                  </div>
                  <div className="rounded-lg bg-[#EFF6FF]/60 p-3">
                    <div className="text-[11px] font-medium text-[#1D4ED8]">Tailored Proposal</div>
                    <p className="mt-1 text-xs leading-relaxed text-[#0F172A]">{diff.after}</p>
                  </div>
                </div>
                <p className="mt-2.5 text-xs leading-relaxed text-[#475569]">
                  <span className="font-medium text-[#0F172A]">Why: </span>
                  {diff.rationale}
                </p>
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 3: Custom Intro Pitch */}
      {activeTab === 'pitch' && (
        <div className="rounded-xl border border-[#E2E8F0] bg-white p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] pb-3">
            <div>
              <h4 className="text-sm font-semibold text-[#0F172A]">Custom Collective.work Intro Pitch</h4>
              <p className="text-xs text-[#64748B]">
                Prepared for direct Quick Apply submission alongside CV v{activeRevision.version}.
              </p>
            </div>
            <button
              type="button"
              onClick={handleCopyPitch}
              className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC]"
            >
              {copiedPitch ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[#15803D]" aria-hidden="true" />
                  Copied Pitch
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-[#475569]" aria-hidden="true" />
                  Copy Pitch
                </>
              )}
            </button>
          </div>
          <pre className="mt-4 whitespace-pre-wrap font-sans text-sm leading-relaxed text-[#1E293B]">
            {introPitch}
          </pre>
        </div>
      )}
    </div>
  );
}
