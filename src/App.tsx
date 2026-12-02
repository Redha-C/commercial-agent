/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Briefcase,
  CheckCircle2,
  Server,
  Smartphone,
  UserRound,
  X,
} from 'lucide-react';
import type { IntegrationStatus, MasterProfile, Mission } from './shared/types';
import {
  discoverMissions,
  fetchMissions,
  fetchProfile,
  fetchStatus,
  importMission,
  removeMission,
  reviseMissionCv,
  sendTelegramAlert,
  skipMission,
  tailorMissionCv,
  updateProfile,
  validateAndApplyMission,
} from './utils/api';
import { MasterProfileView } from './components/MasterProfileView';
import { MobileValidationQueue } from './components/MobileValidationQueue';
import { PipelineWorkspace } from './components/PipelineWorkspace';
import { ScanImportModal } from './components/ScanImportModal';
import { VpsKitView } from './components/VpsKitView';

type AppView = 'pipeline' | 'mobile' | 'profile' | 'vps';

function readInitialRoute(): { view: AppView; missionId: string | null } {
  const params = new URLSearchParams(window.location.search);
  const rawView = params.get('view');
  const missionId = params.get('mission');
  const view: AppView =
    rawView === 'mobile' || rawView === 'profile' || rawView === 'vps' ? rawView : 'pipeline';
  return { view, missionId };
}

export default function App() {
  const initialRoute = readInitialRoute();
  const [view, setView] = useState<AppView>(initialRoute.view);
  const [selectedMissionId, setSelectedMissionId] = useState<string | null>(initialRoute.missionId);
  const [profile, setProfile] = useState<MasterProfile | null>(null);
  const [missions, setMissions] = useState<Mission[]>([]);
  const [integrations, setIntegrations] = useState<IntegrationStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [scanModalOpen, setScanModalOpen] = useState(false);
  const [scanModalMode, setScanModalMode] = useState<'discover' | 'import'>('discover');

  const notify = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((current) => (current === message ? null : current));
    }, 3600);
  }, []);

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    setErrorBanner(null);
    try {
      const [statusRes, profileRes, missionsRes] = await Promise.all([
        fetchStatus(),
        fetchProfile(),
        fetchMissions(),
      ]);
      if (statusRes?.integrations) {
        setIntegrations(statusRes.integrations);
      }
      if (profileRes && typeof profileRes.fullName === 'string') {
        setProfile(profileRes);
      }
      const nextMissions = Array.isArray(missionsRes?.missions) ? missionsRes.missions : [];
      setMissions(nextMissions);
      setSelectedMissionId((prev) => prev ?? nextMissions[0]?.id ?? null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to load workspace data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  // Keep desktop workspace synced in real time when you tap Validate or send corrections in Telegram
  useEffect(() => {
    if (integrations?.telegramMode !== 'telegram_bot') return;
    const timer = window.setInterval(async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const latest = await fetchMissions();
        if (Array.isArray(latest?.missions)) {
          setMissions(latest.missions);
        }
      } catch {
        // Silent background refresh
      }
    }, 6000);
    return () => window.clearInterval(timer);
  }, [integrations?.telegramMode]);

  const upsertMission = useCallback((updated: Mission) => {
    if (!updated || !updated.id) return;
    setMissions((prev) => {
      const list = Array.isArray(prev) ? prev : [];
      const exists = list.some((m) => m.id === updated.id);
      if (!exists) return [updated, ...list];
      return list.map((m) => (m.id === updated.id ? updated : m));
    });
  }, []);

  const handleDiscover = async (query: string) => {
    setErrorBanner(null);
    const result = await discoverMissions(query);
    if (Array.isArray(result?.missions)) {
      setMissions(result.missions);
    }
    const createdList = Array.isArray(result?.created) ? result.created : [];
    if (createdList[0]) {
      setSelectedMissionId(createdList[0].id);
      setView('pipeline');
    }
    notify(`Discovered ${createdList.length} Collective.work opportunities.`);
  };

  const handleImport = async (input: { url?: string; brief?: string }) => {
    setErrorBanner(null);
    const result = await importMission(input);
    if (Array.isArray(result?.missions)) {
      setMissions(result.missions);
    }
    if (result?.mission?.id) {
      setSelectedMissionId(result.mission.id);
      setView('pipeline');
      notify(`Imported "${result.mission.title}".`);
    }
  };

  const handleTailor = async (missionId: string) => {
    setBusyAction(`tailor:${missionId}`);
    setErrorBanner(null);
    try {
      const updated = await tailorMissionCv(missionId);
      upsertMission(updated);
      notify(`Prepared tailored CV v${updated.latestRevision?.version ?? 1} with diff highlights.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to tailor CV.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRevise = async (missionId: string, feedback: string) => {
    setBusyAction(`revise:${missionId}`);
    setErrorBanner(null);
    try {
      const updated = await reviseMissionCv(missionId, feedback);
      upsertMission(updated);
      notify(`Updated CV to v${updated.latestRevision?.version ?? 2} with your corrections.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to revise CV.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleValidate = async (missionId: string) => {
    setBusyAction(`validate:${missionId}`);
    setErrorBanner(null);
    try {
      const { mission, receipt } = await validateAndApplyMission(missionId);
      upsertMission(mission);
      notify(
        receipt.mode === 'vps_worker'
          ? `Dispatched to VPS worker (${receipt.referenceId}).`
          : `Validated (${receipt.referenceId}). Ready for Collective.work submission.`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Validation failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSendTelegram = async (missionId: string) => {
    setBusyAction(`telegram:${missionId}`);
    setErrorBanner(null);
    try {
      const { mission, receipt } = await sendTelegramAlert(missionId);
      upsertMission(mission);
      notify(
        receipt.deliveryMode === 'preview_only'
          ? 'Prepared Telegram alert preview & mobile deep link.'
          : 'Telegram validation alert delivered to your phone.'
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Telegram alert failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSkip = async (missionId: string) => {
    setBusyAction(`skip:${missionId}`);
    setErrorBanner(null);
    try {
      const updated = await skipMission(missionId);
      upsertMission(updated);
      notify('Mission marked as skipped.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to skip mission.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDelete = async (missionId: string) => {
    setErrorBanner(null);
    try {
      await removeMission(missionId);
      setMissions((prev) => {
        const list = Array.isArray(prev) ? prev : [];
        const remaining = list.filter((m) => m.id !== missionId);
        if (selectedMissionId === missionId) {
          setSelectedMissionId(remaining[0]?.id ?? null);
        }
        return remaining;
      });
      notify('Removed mission from pipeline.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to delete mission.');
    }
  };

  const handleSaveProfile = async (updated: MasterProfile) => {
    setErrorBanner(null);
    const saved = await updateProfile(updated);
    setProfile(saved);
    notify('Master Data Engineer profile saved.');
  };

  const safeMissions = Array.isArray(missions) ? missions : [];
  const pendingCount = safeMissions.filter((m) => m.status === 'awaiting_validation').length;

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      {/* Desktop Top Bar: Strict 3-Zone Contract (Wordmark | 4 Nav Links | 1 Primary CTA) */}
      <header className="sticky top-0 z-30 border-b border-[#E2E8F0] bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex h-[52px] max-w-7xl items-center justify-between gap-8 px-4 sm:h-16 sm:px-6 lg:px-8">
          {/* Zone 1: Single-element Brand Wordmark */}
          <button
            type="button"
            onClick={() => setView('pipeline')}
            className="shrink-0 whitespace-nowrap font-display text-lg font-bold tracking-tight text-[#0F172A]"
          >
            MissionDesk
          </button>

          {/* Zone 2: 4 Single-line Navigation Links (Desktop) */}
          <nav
            aria-label="Primary navigation"
            className="hidden items-center gap-7 text-sm font-medium md:flex"
          >
            {(
              [
                ['pipeline', 'Pipeline'],
                ['mobile', pendingCount > 0 ? `Mobile Queue (${pendingCount})` : 'Mobile Queue'],
                ['profile', 'Master Profile'],
                ['vps', 'VPS Kit'],
              ] as Array<[AppView, string]>
            ).map(([key, label]) => {
              const active = view === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setView(key)}
                  className={`relative shrink-0 whitespace-nowrap py-1 text-sm ${
                    active
                      ? 'font-semibold text-[#0F172A] after:absolute after:inset-x-0 after:-bottom-[19px] after:h-[2px] after:bg-[#1D4ED8]'
                      : 'text-[#475569] hover:text-[#0F172A]'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => {
                setScanModalMode('discover');
                setScanModalOpen(true);
              }}
              className="inline-flex min-h-[38px] shrink-0 items-center whitespace-nowrap rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF]"
            >
              Scan Missions
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Viewport */}
      <main className="mx-auto max-w-7xl px-4 pb-24 pt-5 sm:px-6 sm:pt-6 md:pb-12 lg:px-8">
        {errorBanner && (
          <div
            role="alert"
            className="mb-5 flex items-start justify-between gap-3 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C]"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errorBanner}</span>
            </div>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              aria-label="Dismiss error"
              className="shrink-0 text-[#B91C1C] hover:opacity-75"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {loading || !profile ? (
          <div className="space-y-4">
            <div className="h-24 animate-pulse rounded-xl border border-[#E2E8F0] bg-white" />
            <div className="grid gap-6 lg:grid-cols-12">
              <div className="h-96 animate-pulse rounded-xl border border-[#E2E8F0] bg-white lg:col-span-4" />
              <div className="h-96 animate-pulse rounded-xl border border-[#E2E8F0] bg-white lg:col-span-8" />
            </div>
          </div>
        ) : (
          <>
            {view === 'pipeline' && (
              <PipelineWorkspace
                missions={safeMissions}
                selectedMissionId={selectedMissionId}
                profile={profile}
                integrations={integrations}
                busyAction={busyAction}
                onSelectMission={setSelectedMissionId}
                onOpenImport={() => {
                  setScanModalMode('import');
                  setScanModalOpen(true);
                }}
                onOpenDiscover={() => {
                  setScanModalMode('discover');
                  setScanModalOpen(true);
                }}
                onTailor={handleTailor}
                onRevise={handleRevise}
                onValidate={handleValidate}
                onSendTelegram={handleSendTelegram}
                onSkip={handleSkip}
                onDelete={handleDelete}
                onOpenMobileQueue={(id) => {
                  setSelectedMissionId(id);
                  setView('mobile');
                }}
              />
            )}

            {view === 'mobile' && (
              <MobileValidationQueue
                missions={safeMissions}
                focusedMissionId={selectedMissionId}
                profile={profile}
                integrations={integrations}
                busyAction={busyAction}
                onSelectMission={setSelectedMissionId}
                onTailor={handleTailor}
                onRevise={handleRevise}
                onValidate={handleValidate}
                onSendTelegram={handleSendTelegram}
              />
            )}

            {view === 'profile' && (
              <MasterProfileView profile={profile} onSave={handleSaveProfile} />
            )}

            {view === 'vps' && <VpsKitView integrations={integrations} />}
          </>
        )}
      </main>

      {/* Mobile Fixed Thumb-Zone Bottom Tab Bar (<768px only, 64px height) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 left-0 right-0 z-40 border-t border-[#E2E8F0] bg-white/95 backdrop-blur-md pb-safe md:hidden"
      >
        <div className="grid h-16 grid-cols-4 items-center">
          {(
            [
              ['pipeline', 'Pipeline', Briefcase],
              ['mobile', pendingCount > 0 ? `Validate (${pendingCount})` : 'Validate', Smartphone],
              ['profile', 'Profile', UserRound],
              ['vps', 'VPS Kit', Server],
            ] as const
          ).map(([key, label, Icon]) => {
            const active = view === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setView(key)}
                className={`flex min-h-[44px] flex-col items-center justify-center gap-1 ${
                  active ? 'text-[#1D4ED8]' : 'text-[#64748B]'
                }`}
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
                <span className="text-[10px] font-medium tracking-tight">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Live Scan & Import Modal */}
      <ScanImportModal
        open={scanModalOpen}
        initialMode={scanModalMode}
        onClose={() => setScanModalOpen(false)}
        onDiscover={handleDiscover}
        onImport={handleImport}
      />

      {/* Non-blocking Confirmation Toast */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-20 right-4 z-50 flex items-center gap-2 rounded-xl border border-[#CBD5E1] bg-[#0F172A] px-4 py-3 text-xs font-medium text-white shadow-lg md:bottom-6 md:right-6"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-[#4ADE80]" aria-hidden="true" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}
