import { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileEdit,
  Loader2,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import type { IntegrationStatus, MasterProfile, Mission } from '../shared/types';
import { safeExternalHref } from '../utils/api';
import { CvStudioView } from './CvStudioView';

interface MobileValidationQueueProps {
  missions: Mission[];
  focusedMissionId: string | null;
  profile: MasterProfile;
  integrations: IntegrationStatus | null;
  busyAction: string | null;
  onSelectMission: (id: string) => void;
  onTailor: (missionId: string) => Promise<void>;
  onRevise: (missionId: string, feedback: string) => Promise<void>;
  onValidate: (missionId: string) => Promise<void>;
  onSendTelegram: (missionId: string) => Promise<void>;
}

export function MobileValidationQueue({
  missions,
  focusedMissionId,
  profile,
  integrations,
  busyAction,
  onSelectMission,
  onTailor,
  onRevise,
  onValidate,
  onSendTelegram,
}: MobileValidationQueueProps) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [copiedDeepLink, setCopiedDeepLink] = useState(false);

  const pendingMissions = missions.filter(
    (m) => m.status === 'awaiting_validation' || m.status === 'revision_requested'
  );
  const queueList = pendingMissions.length > 0 ? pendingMissions : missions;
  const activeMission =
    missions.find((m) => m.id === focusedMissionId) ?? queueList[0] ?? null;

  const deepLinkUrl = activeMission
    ? `${(integrations?.appBaseUrl || window.location.origin).replace(/\/$/, '')}/?view=mobile&mission=${encodeURIComponent(activeMission.id)}`
    : '';

  const handleCopyDeepLink = async () => {
    if (!deepLinkUrl) return;
    try {
      await navigator.clipboard.writeText(deepLinkUrl);
      setCopiedDeepLink(true);
      setTimeout(() => setCopiedDeepLink(false), 1800);
    } catch {
      // Ignore if clipboard unavailable
    }
  };

  const handleSubmitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeMission || !feedback.trim()) return;
    await onRevise(activeMission.id, feedback.trim());
    setFeedback('');
    setSheetOpen(false);
  };

  const isBusy = (prefix: string) =>
    activeMission ? busyAction === `${prefix}:${activeMission.id}` : false;

  if (!activeMission) {
    return (
      <div className="rounded-2xl border border-[#E2E8F0] bg-white p-8 text-center">
        <h2 className="text-base font-semibold text-[#0F172A]">Validation queue is empty</h2>
        <p className="mt-1.5 text-sm text-[#64748B]">
          Discover a mission on Collective.work and prepare a tailored CV to review it here.
        </p>
      </div>
    );
  }

  const isApplied =
    activeMission.status === 'applied' || activeMission.status === 'validated_applying';

  return (
    <div className="grid gap-6 lg:grid-cols-12 lg:items-start">
      {/* Left Queue Selector (Horizontal scroller on mobile, vertical sidebar on desktop) */}
      <aside className="lg:col-span-4">
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-4">
          <div className="flex items-baseline justify-between gap-2 border-b border-[#E2E8F0] pb-3">
            <h2 className="text-sm font-semibold text-[#0F172A]">Phone Validation Queue</h2>
            <span className="font-mono text-xs text-[#B45309] tabular-nums">
              {pendingMissions.length} pending
            </span>
          </div>
          <p className="mt-2.5 text-xs leading-relaxed text-[#64748B]">
            Each mission arrives with the job title, direct Collective.work link, and tailored CV so you can approve or request edits from your phone.
          </p>

          <div className="mt-3 flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0">
            {queueList.map((m) => {
              const selected = m.id === activeMission.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onSelectMission(m.id)}
                  className={`min-h-[56px] min-w-[230px] shrink-0 rounded-xl border px-3.5 py-2.5 text-left lg:min-w-0 ${
                    selected
                      ? 'border-[#1D4ED8] bg-[#EFF6FF]/70'
                      : 'border-[#E2E8F0] bg-white hover:bg-[#F8FAFC]'
                  }`}
                >
                  <div className="flex items-baseline justify-between gap-2 text-[11px]">
                    <span
                      className={
                        m.status === 'awaiting_validation'
                          ? 'font-semibold text-[#B45309]'
                          : m.status === 'applied' || m.status === 'validated_applying'
                            ? 'font-semibold text-[#15803D]'
                            : 'text-[#64748B]'
                      }
                    >
                      {m.status === 'awaiting_validation'
                        ? 'Needs Approval'
                        : m.status === 'applied' || m.status === 'validated_applying'
                          ? 'Validated'
                          : 'Draft'}
                    </span>
                    <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
                      {m.fitScore}%
                    </span>
                  </div>
                  <div className="mt-1 line-clamp-1 text-xs font-semibold text-[#0F172A]">
                    {m.title}
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-[#64748B] tabular-nums">
                    {m.tjm} · {m.location}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Mobile Deep-Link / Telegram Share Strip */}
          <div className="mt-4 border-t border-[#E2E8F0] pt-3">
            <div className="text-xs font-medium text-[#0F172A]">Phone Link & Telegram Bot</div>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onSendTelegram(activeMission.id)}
                disabled={isBusy('telegram') || !activeMission.latestRevision}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#CBD5E1] bg-white px-3 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50"
              >
                {isBusy('telegram') ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="h-3.5 w-3.5 text-[#0369A1]" aria-hidden="true" />
                )}
                Send to Telegram
              </button>
              <button
                type="button"
                onClick={handleCopyDeepLink}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#CBD5E1] bg-white px-3 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC]"
              >
                {copiedDeepLink ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#15803D]" aria-hidden="true" />
                    Link Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 text-[#475569]" aria-hidden="true" />
                    Copy Phone Link
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Mobile-Optimized Approval Card */}
      <section className="space-y-4 lg:col-span-8">
        <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6">
          {/* Job Title + Job Link */}
          <div className="border-b border-[#E2E8F0] pb-4">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#64748B]">
              <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
                {activeMission.fitScore}% Fit
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono text-[#0F172A] tabular-nums">{activeMission.tjm}</span>
              <span aria-hidden="true">·</span>
              <span>{activeMission.location}</span>
              <span aria-hidden="true">·</span>
              <span>{activeMission.remotePolicy}</span>
            </div>

            <h1 className="mt-2 text-xl font-bold tracking-tight text-[#0F172A] sm:text-2xl">
              {activeMission.title}
            </h1>

            <div className="mt-2.5 flex flex-wrap items-center gap-3">
              <a
                href={safeExternalHref(activeMission.jobUrl)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[40px] items-center gap-1.5 text-xs font-semibold text-[#1D4ED8] hover:underline"
              >
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
                {activeMission.jobUrl}
              </a>
            </div>
          </div>

          {/* Primary Decision Buttons (Large 48px touch targets) */}
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {!activeMission.latestRevision ? (
              <button
                type="button"
                onClick={() => onTailor(activeMission.id)}
                disabled={isBusy('tailor')}
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#1D4ED8] px-5 text-sm font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-60 sm:col-span-2"
              >
                {isBusy('tailor') ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    Preparing Proposed CV…
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" aria-hidden="true" />
                    Generate Proposed CV for Review
                  </>
                )}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => onValidate(activeMission.id)}
                  disabled={isBusy('validate') || isApplied}
                  className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#1D4ED8] px-5 text-sm font-semibold text-white hover:bg-[#1E40AF] active:scale-[0.99] disabled:bg-[#15803D]"
                >
                  {isBusy('validate') ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      Applying on your behalf…
                    </>
                  ) : isApplied ? (
                    <>
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      Validated & Dispatched
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      Validate before applying
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setSheetOpen(true)}
                  disabled={isBusy('revise')}
                  className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-[#CBD5E1] bg-white px-5 text-sm font-semibold text-[#0F172A] hover:bg-[#F8FAFC] active:scale-[0.99]"
                >
                  <FileEdit className="h-4 w-4 text-[#475569]" aria-hidden="true" />
                  Request corrections
                </button>
              </>
            )}
          </div>

          {/* Receipt after validation */}
          {activeMission.vpsDispatchReceipt && (
            <div className="mt-4 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] p-4">
              <div className="text-xs font-semibold text-[#15803D]">
                Validated · {activeMission.vpsDispatchReceipt.referenceId}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[#166534]">
                {activeMission.vpsDispatchReceipt.message}
              </p>
            </div>
          )}
        </div>

        {/* Actual Proposed CV + Diff Highlights + Intro Pitch */}
        {activeMission.latestRevision && (
          <CvStudioView mission={activeMission} profile={profile} compact />
        )}
      </section>

      {/* Bottom Sheet / Modal for Phone Correction Requests */}
      {sheetOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-[#0F172A]/45 backdrop-blur-[2px] sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="correction-sheet-title"
        >
          <div className="w-full max-w-lg rounded-t-3xl border border-[#E2E8F0] bg-white p-5 pb-safe shadow-xl sm:rounded-2xl sm:p-6">
            <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-[#CBD5E1] sm:hidden" />
            <div className="flex items-start justify-between gap-3 border-b border-[#E2E8F0] pb-3">
              <div>
                <h3 id="correction-sheet-title" className="text-base font-bold text-[#0F172A]">
                  Request CV Corrections
                </h3>
                <p className="mt-0.5 text-xs text-[#64748B]">
                  Tell the agent what to adjust—CV v{(activeMission.latestRevision?.version ?? 1) + 1} will regenerate immediately for re-validation.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSheetOpen(false)}
                aria-label="Close correction sheet"
                className="flex h-10 w-10 items-center justify-center rounded-lg text-[#64748B] hover:bg-[#F1F5F9]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitCorrection} className="mt-4 space-y-4">
              <div className="flex flex-wrap gap-2">
                {[
                  'Make the intro pitch shorter and in English',
                  'Emphasize AWS FinOps savings and Terraform IaC',
                  'Adjust TJM framing to 700 €/day',
                ].map((quickPrompt) => (
                  <button
                    key={quickPrompt}
                    type="button"
                    onClick={() =>
                      setFeedback((prev) => (prev ? `${prev}. ${quickPrompt}` : quickPrompt))
                    }
                    className="min-h-[36px] rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-left text-xs text-[#334155] hover:border-[#CBD5E1]"
                  >
                    + {quickPrompt}
                  </button>
                ))}
              </div>

              <textarea
                rows={4}
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
                placeholder="Describe exact edits to skills, mission bullets, TJM, or intro pitch…"
                className="w-full rounded-xl border border-[#CBD5E1] bg-white p-3.5 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#1D4ED8] focus:outline-none"
              />

              <button
                type="submit"
                disabled={isBusy('revise') || !feedback.trim()}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#0F172A] px-5 text-sm font-semibold text-white hover:bg-[#1E293B] disabled:opacity-50"
              >
                {isBusy('revise') ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    Revising CV & Updating Diffs…
                  </>
                ) : (
                  'Regenerate Tailored CV'
                )}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
