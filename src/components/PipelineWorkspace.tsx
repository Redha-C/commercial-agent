import { useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  FileEdit,
  Link2,
  Loader2,
  RefreshCw,
  Search,
  Send,
  Smartphone,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { IntegrationStatus, MasterProfile, Mission, MissionStatus } from '../shared/types';
import { safeExternalHref } from '../utils/api';
import { CvStudioView } from './CvStudioView';

interface PipelineWorkspaceProps {
  missions: Mission[];
  selectedMissionId: string | null;
  profile: MasterProfile;
  integrations: IntegrationStatus | null;
  busyAction: string | null;
  onSelectMission: (id: string) => void;
  onOpenImport: () => void;
  onOpenDiscover: () => void;
  onTailor: (missionId: string) => Promise<void>;
  onRevise: (missionId: string, feedback: string) => Promise<void>;
  onValidate: (missionId: string) => Promise<void>;
  onSendTelegram: (missionId: string) => Promise<void>;
  onSkip: (missionId: string) => Promise<void>;
  onDelete: (missionId: string) => Promise<void>;
  onOpenMobileQueue: (missionId: string) => void;
}

type FilterKey = 'all' | 'awaiting_validation' | 'discovered' | 'applied';

const STATUS_META: Record<MissionStatus, { label: string; colorClass: string }> = {
  discovered: { label: 'Discovered · Needs CV', colorClass: 'text-[#475569]' },
  awaiting_validation: { label: 'Awaiting Validation', colorClass: 'text-[#B45309]' },
  revision_requested: { label: 'Revising CV', colorClass: 'text-[#0369A1]' },
  validated_applying: { label: 'Dispatched to VPS Worker', colorClass: 'text-[#15803D]' },
  applied: { label: 'Validated & Applied', colorClass: 'text-[#15803D]' },
  skipped: { label: 'Skipped', colorClass: 'text-[#64748B]' },
};

export function PipelineWorkspace({
  missions,
  selectedMissionId,
  profile,
  integrations,
  busyAction,
  onSelectMission,
  onOpenImport,
  onOpenDiscover,
  onTailor,
  onRevise,
  onValidate,
  onSendTelegram,
  onSkip,
  onDelete,
  onOpenMobileQueue,
}: PipelineWorkspaceProps) {
  const [filter, setFilter] = useState<FilterKey>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showCorrectionBox, setShowCorrectionBox] = useState(false);
  const [correctionText, setCorrectionText] = useState('');

  const filteredMissions = missions.filter((m) => {
    if (filter === 'awaiting_validation' && m.status !== 'awaiting_validation') return false;
    if (filter === 'discovered' && m.status !== 'discovered') return false;
    if (filter === 'applied' && m.status !== 'applied' && m.status !== 'validated_applying') {
      return false;
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const hay = `${m.title} ${m.companyOrPartner} ${m.stack.join(' ')} ${m.location}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const selectedMission =
    missions.find((m) => m.id === selectedMissionId) ?? filteredMissions[0] ?? null;

  const counts = {
    all: missions.length,
    awaiting_validation: missions.filter((m) => m.status === 'awaiting_validation').length,
    discovered: missions.filter((m) => m.status === 'discovered').length,
    applied: missions.filter((m) => m.status === 'applied' || m.status === 'validated_applying')
      .length,
  };

  const handleRevisionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMission || !correctionText.trim()) return;
    await onRevise(selectedMission.id, correctionText.trim());
    setCorrectionText('');
    setShowCorrectionBox(false);
  };

  const isSelectedBusy = (prefix: string) =>
    selectedMission ? busyAction === `${prefix}:${selectedMission.id}` : false;

  return (
    <div className="space-y-5">
      {/* Summary Metrics Strip — flat single-elevation bar with hairline dividers */}
      <section className="grid grid-cols-2 divide-y divide-[#E2E8F0] rounded-xl border border-[#E2E8F0] bg-white sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <div className="px-5 py-4">
          <div className="text-xs text-[#64748B]">Awaiting Phone Validation</div>
          <div className="mt-1 font-mono text-2xl font-semibold text-[#B45309] tabular-nums">
            {counts.awaiting_validation}
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs text-[#64748B]">New Missions to Tailor</div>
          <div className="mt-1 font-mono text-2xl font-semibold text-[#0F172A] tabular-nums">
            {counts.discovered}
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs text-[#64748B]">Validated & Dispatched</div>
          <div className="mt-1 font-mono text-2xl font-semibold text-[#15803D] tabular-nums">
            {counts.applied}
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-xs text-[#64748B]">Target Daily Rate (TJM)</div>
          <div className="mt-1 font-mono text-2xl font-semibold text-[#0F172A] tabular-nums">
            {profile.targetTjm} €/j
          </div>
        </div>
      </section>

      {/* Toolbar: Segmented Filter + Search + Import URL */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#E2E8F0]/60 p-1">
          {(
            [
              ['all', `All (${counts.all})`],
              ['awaiting_validation', `Awaiting Validation (${counts.awaiting_validation})`],
              ['discovered', `To Tailor (${counts.discovered})`],
              ['applied', `Applied (${counts.applied})`],
            ] as Array<[FilterKey, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`min-h-[36px] whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium ${
                filter === key
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-1 items-center justify-end gap-2.5 sm:flex-initial">
          <div className="relative flex-1 sm:w-64 sm:flex-initial">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#94A3B8]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter stack, title, city…"
              className="min-h-[38px] w-full rounded-lg border border-[#CBD5E1] bg-white pl-9 pr-3 text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#1D4ED8] focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={onOpenImport}
            className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC]"
          >
            <Link2 className="h-3.5 w-3.5 text-[#475569]" aria-hidden="true" />
            Import URL
          </button>
        </div>
      </div>

      {/* Main Master-Detail Split */}
      <div className="grid gap-6 lg:grid-cols-12 lg:items-start">
        {/* Left Pane: Mission Pipeline List */}
        <div className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-white lg:col-span-4">
          <div className="flex items-center justify-between border-b border-[#E2E8F0] px-4 py-3">
            <h2 className="text-sm font-semibold text-[#0F172A]">Collective.work Opportunities</h2>
            <span className="font-mono text-xs text-[#64748B] tabular-nums">
              {filteredMissions.length} listed
            </span>
          </div>

          {filteredMissions.length === 0 ? (
            <div className="p-6 text-center">
              <p className="text-sm font-medium text-[#0F172A]">No matching missions</p>
              <p className="mt-1 text-xs text-[#64748B]">
                Run a live scan on Collective.work or paste a mission URL to start tailoring your CV.
              </p>
              <button
                type="button"
                onClick={onOpenDiscover}
                className="mt-4 inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-medium text-white hover:bg-[#1E40AF]"
              >
                Scan Collective.work
              </button>
            </div>
          ) : (
            <ul className="divide-y divide-[#E2E8F0]">
              {filteredMissions.map((mission) => {
                const isSelected = selectedMission?.id === mission.id;
                const statusInfo = STATUS_META[mission.status];
                return (
                  <li key={mission.id}>
                    <button
                      type="button"
                      onClick={() => {
                        onSelectMission(mission.id);
                        setShowCorrectionBox(false);
                      }}
                      className={`w-full px-4 py-3.5 text-left ${
                        isSelected ? 'bg-[#EFF6FF]/75' : 'hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className={`text-xs font-medium ${statusInfo.colorClass}`}>
                          {statusInfo.label}
                        </span>
                        <span className="font-mono text-xs font-semibold text-[#0F172A] tabular-nums">
                          {mission.fitScore}% fit
                        </span>
                      </div>
                      <h3 className="mt-1 line-clamp-2 text-sm font-semibold text-[#0F172A]">
                        {mission.title}
                      </h3>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-[#64748B]">
                        <span className="font-mono text-[#334155] tabular-nums">{mission.tjm}</span>
                        <span aria-hidden="true">·</span>
                        <span>{mission.location}</span>
                      </div>
                      <p className="mt-1 truncate text-xs text-[#64748B]">
                        {mission.stack.slice(0, 5).join(' · ')}
                      </p>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Right Pane: Mission Detail + CV Studio + Validation Gate */}
        <div className="lg:col-span-8">
          {!selectedMission ? (
            <div className="rounded-xl border border-[#E2E8F0] bg-white p-10 text-center">
              <p className="text-sm font-medium text-[#0F172A]">Select a mission to inspect</p>
              <p className="mt-1 text-xs text-[#64748B]">
                Choose a Collective.work listing on the left or run a new scan.
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Mission Header & Validation Card */}
              <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 sm:p-6">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                      <span className={`font-semibold ${STATUS_META[selectedMission.status].colorClass}`}>
                        {STATUS_META[selectedMission.status].label}
                      </span>
                      <span className="text-[#CBD5E1]" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono font-semibold text-[#0F172A] tabular-nums">
                        {selectedMission.fitScore}% Profile Match
                      </span>
                      <span className="text-[#CBD5E1]" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-[#64748B]">{selectedMission.companyOrPartner}</span>
                    </div>

                    <h2 className="mt-1.5 text-xl font-bold tracking-tight text-[#0F172A]">
                      {selectedMission.title}
                    </h2>

                    <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#475569]">
                      <span className="font-mono font-medium text-[#0F172A] tabular-nums">
                        {selectedMission.tjm}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{selectedMission.location}</span>
                      <span aria-hidden="true">·</span>
                      <span>{selectedMission.remotePolicy}</span>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-4 text-xs">
                      <a
                        href={safeExternalHref(selectedMission.jobUrl)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 font-medium text-[#1D4ED8] hover:underline"
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        Open job link on Collective.work
                      </a>
                      <button
                        type="button"
                        onClick={() => onOpenMobileQueue(selectedMission.id)}
                        className="inline-flex items-center gap-1.5 font-medium text-[#475569] hover:text-[#0F172A]"
                      >
                        <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
                        Open in Phone Review View
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onDelete(selectedMission.id)}
                    aria-label="Delete mission"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#94A3B8] hover:bg-[#FEF2F2] hover:text-[#B91C1C]"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>

                {/* Fit Rationale & Stack */}
                <div className="mt-4 border-t border-[#F1F5F9] pt-4">
                  <p className="text-sm leading-relaxed text-[#334155]">
                    {selectedMission.rawDescription}
                  </p>
                  <p className="mt-2.5 text-xs leading-relaxed text-[#475569]">
                    <span className="font-semibold text-[#0F172A]">Match Assessment: </span>
                    {selectedMission.fitSummary}
                  </p>
                  <p className="mt-2 font-mono text-xs text-[#64748B]">
                    {selectedMission.stack.join(' · ')}
                  </p>
                </div>

                {/* Action Bar: Tailor OR Validate Before Applying + Request Corrections + Telegram */}
                <div className="mt-5 flex flex-wrap items-center gap-2.5 border-t border-[#E2E8F0] pt-4">
                  {!selectedMission.latestRevision ? (
                    <button
                      type="button"
                      onClick={() => onTailor(selectedMission.id)}
                      disabled={isSelectedBusy('tailor')}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#1D4ED8] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-60"
                    >
                      {isSelectedBusy('tailor') ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          Tailoring CV & Diff Highlights…
                        </>
                      ) : (
                        <>
                          <Sparkles className="h-4 w-4" aria-hidden="true" />
                          Prepare Tailored CV & Pitch
                        </>
                      )}
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => onValidate(selectedMission.id)}
                        disabled={
                          isSelectedBusy('validate') ||
                          selectedMission.status === 'applied' ||
                          selectedMission.status === 'validated_applying'
                        }
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#1D4ED8] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:bg-[#15803D] disabled:opacity-90"
                      >
                        {isSelectedBusy('validate') ? (
                          <>
                            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                            Dispatching Application…
                          </>
                        ) : selectedMission.status === 'applied' ||
                          selectedMission.status === 'validated_applying' ? (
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
                        onClick={() => setShowCorrectionBox((prev) => !prev)}
                        disabled={isSelectedBusy('revise')}
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#CBD5E1] bg-white px-4 py-2.5 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC]"
                      >
                        <FileEdit className="h-4 w-4 text-[#475569]" aria-hidden="true" />
                        Request corrections
                      </button>

                      <button
                        type="button"
                        onClick={() => onSendTelegram(selectedMission.id)}
                        disabled={isSelectedBusy('telegram')}
                        className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#CBD5E1] bg-white px-4 py-2.5 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC]"
                      >
                        {isSelectedBusy('telegram') ? (
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        ) : (
                          <Send className="h-4 w-4 text-[#0369A1]" aria-hidden="true" />
                        )}
                        Send Telegram Alert
                      </button>

                      {selectedMission.status !== 'applied' && (
                        <button
                          type="button"
                          onClick={() => onTailor(selectedMission.id)}
                          disabled={isSelectedBusy('tailor')}
                          className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2.5 text-xs font-medium text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A] disabled:opacity-60"
                        >
                          {isSelectedBusy('tailor') ? (
                            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          ) : (
                            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          Re-tailor CV
                        </button>
                      )}

                      {selectedMission.status !== 'skipped' &&
                        selectedMission.status !== 'applied' && (
                          <button
                            type="button"
                            onClick={() => onSkip(selectedMission.id)}
                            className="ml-auto min-h-[40px] px-2 text-xs font-medium text-[#64748B] hover:text-[#0F172A]"
                          >
                            Skip
                          </button>
                        )}
                    </>
                  )}
                </div>

                {/* Inline Correction Composer */}
                {showCorrectionBox && selectedMission.latestRevision && (
                  <form
                    onSubmit={handleRevisionSubmit}
                    className="mt-4 rounded-xl border border-[#CBD5E1] bg-[#F8FAFC] p-4"
                  >
                    <label
                      htmlFor="desktop-correction-input"
                      className="block text-xs font-semibold text-[#0F172A]"
                    >
                      What should the CV agent correct before applying?
                    </label>
                    <textarea
                      id="desktop-correction-input"
                      rows={3}
                      value={correctionText}
                      onChange={(e) => setCorrectionText(e.target.value)}
                      placeholder="Example: Highlight my Terraform Staging/Prod CI/CD work more prominently, keep the intro pitch in English, and frame target TJM at 700 €/day."
                      className="mt-2 w-full rounded-lg border border-[#CBD5E1] bg-white px-3 py-2 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#1D4ED8] focus:outline-none"
                    />
                    <div className="mt-3 flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowCorrectionBox(false)}
                        className="min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-medium text-[#475569] hover:bg-[#E2E8F0]/60"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={isSelectedBusy('revise') || !correctionText.trim()}
                        className="inline-flex min-h-[38px] items-center gap-2 rounded-lg bg-[#0F172A] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#1E293B] disabled:opacity-50"
                      >
                        {isSelectedBusy('revise') ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            Regenerating CV…
                          </>
                        ) : (
                          'Apply Corrections & Regenerate'
                        )}
                      </button>
                    </div>
                  </form>
                )}

                {/* Dispatch / Application Receipt */}
                {selectedMission.vpsDispatchReceipt && (
                  <div className="mt-4 rounded-xl border border-[#BBF7D0] bg-[#F0FDF4] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-[#15803D]">
                        Application Validated · Ref {selectedMission.vpsDispatchReceipt.referenceId}
                      </span>
                      <span className="font-mono text-[#166534]">
                        Mode: {selectedMission.vpsDispatchReceipt.mode === 'vps_worker'
                          ? `VPS Playwright (${selectedMission.vpsDispatchReceipt.environment})`
                          : 'Bootstrap Handoff'}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-[#166534]">
                      {selectedMission.vpsDispatchReceipt.message}
                    </p>
                  </div>
                )}

                {/* Telegram Alert Receipt Preview */}
                {selectedMission.lastTelegramReceipt && (
                  <div className="mt-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-[#0F172A]">
                        Telegram Bot Alert ({selectedMission.lastTelegramReceipt.deliveryMode.replace('_', ' ')})
                      </span>
                      <span className="font-mono text-[#64748B]">
                        {integrations?.telegramMode === 'preview_only'
                          ? 'Preview Mode'
                          : 'Telegram Bot Connected'}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[#475569]">
                      {selectedMission.lastTelegramReceipt.statusMessage}
                    </p>
                    <pre className="mt-2.5 whitespace-pre-wrap rounded-lg border border-[#E2E8F0] bg-white p-3 font-mono text-[11px] leading-relaxed text-[#334155]">
                      {selectedMission.lastTelegramReceipt.formattedMessage}
                    </pre>
                  </div>
                )}
              </section>

              {/* Proposed CV Studio (Document + Diff Highlights + Intro Pitch) */}
              {selectedMission.latestRevision && (
                <CvStudioView mission={selectedMission} profile={profile} />
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
