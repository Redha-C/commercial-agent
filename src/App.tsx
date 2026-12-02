/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  AlertCircle,
  Briefcase,
  CheckCircle2,
  Loader2,
  Lock,
  Server,
  Smartphone,
  UserRound,
  X,
} from 'lucide-react';
import { auth, googleProvider } from './firebase';
import type { IntegrationStatus, MasterProfile, Mission } from './shared/types';
import {
  ackPendingTelegramUpdates,
  discoverMissions,
  fetchPendingTelegramUpdates,
  fetchStatus,
  importMission,
  reviseMissionCv,
  sendTelegramAlert,
  tailorMissionCv,
  validateAndApplyMission,
} from './utils/api';
import {
  applyTelegramSyncPatch,
  createUserMission,
  deleteUserMission,
  ensureUserWorkspace,
  saveUserProfile,
  subscribeUserMissions,
  subscribeUserProfile,
  updateUserMissionRevision,
  updateUserMissionTelegramReceipt,
  updateUserMissionValidation,
} from './utils/firestoreStore';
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
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  const [view, setView] = useState<AppView>(initialRoute.view);
  const [selectedMissionId, setSelectedMissionId] = useState<string | null>(initialRoute.missionId);
  const [profile, setProfile] = useState<MasterProfile | null>(null);
  const [missions, setMissions] = useState<Mission[]>([]);
  const [integrations, setIntegrations] = useState<IntegrationStatus | null>(null);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [scanModalOpen, setScanModalOpen] = useState(false);
  const [scanModalMode, setScanModalMode] = useState<'discover' | 'import'>('discover');

  const missionsRef = useRef<Mission[]>([]);
  missionsRef.current = missions;

  const notify = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((current) => (current === message ? null : current));
    }, 3800);
  }, []);

  // 1. Observe Firebase Authentication state
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setProfile(null);
        setMissions([]);
        setLoadingWorkspace(false);
      }
    });
    return () => unsub();
  }, []);

  // 2. Fetch server integration flags (Telegram / Gemini / VPS)
  useEffect(() => {
    void fetchStatus()
      .then((res) => {
        if (res?.integrations) setIntegrations(res.integrations);
      })
      .catch(() => {
        // Non-blocking status check
      });
  }, []);

  // 3. Bootstrap & subscribe to authenticated user's permanent Firestore workspace
  useEffect(() => {
    if (!authReady || !user) return;
    let active = true;
    let unsubProfile: (() => void) | null = null;
    let unsubMissions: (() => void) | null = null;

    setLoadingWorkspace(true);
    setErrorBanner(null);

    void ensureUserWorkspace(user)
      .then(() => {
        if (!active) return;
        unsubProfile = subscribeUserProfile(
          user.uid,
          (nextProfile) => {
            if (!active) return;
            setProfile(nextProfile);
            setLoadingWorkspace(false);
          },
          (err) => {
            if (!active) return;
            setErrorBanner(err.message);
            setLoadingWorkspace(false);
          }
        );

        unsubMissions = subscribeUserMissions(
          user.uid,
          (nextMissions) => {
            if (!active) return;
            setMissions(nextMissions);
            setSelectedMissionId((prev) => {
              if (prev && nextMissions.some((m) => m.id === prev)) return prev;
              return nextMissions[0]?.id ?? null;
            });
          },
          (err) => {
            if (!active) return;
            setErrorBanner(err.message);
          }
        );
      })
      .catch((err) => {
        if (!active) return;
        setErrorBanner(err instanceof Error ? err.message : 'Unable to initialize your workspace.');
        setLoadingWorkspace(false);
      });

    return () => {
      active = false;
      unsubProfile?.();
      unsubMissions?.();
    };
  }, [authReady, user]);

  // 4. Sync Telegram inline button actions ("Validate" / "Request corrections") back into Firestore
  useEffect(() => {
    if (!user || integrations?.telegramMode !== 'telegram_bot') return;

    const timer = window.setInterval(async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const { updates } = await fetchPendingTelegramUpdates();
        if (!Array.isArray(updates) || updates.length === 0) return;

        const ackIds: string[] = [];
        for (const upd of updates) {
          const localMission = missionsRef.current.find((m) => m.id === upd.missionId);
          if (!localMission) {
            ackIds.push(upd.missionId);
            continue;
          }
          if (localMission.status === 'applied') {
            ackIds.push(upd.missionId);
            continue;
          }
          await applyTelegramSyncPatch(user.uid, upd.missionId, {
            status: upd.status,
            latestRevision: upd.latestRevision,
            revisions: upd.revisions,
            telegramSentAt: upd.telegramSentAt,
            lastTelegramReceipt: upd.lastTelegramReceipt,
            vpsDispatchReceipt: upd.vpsDispatchReceipt,
          });
          ackIds.push(upd.missionId);
        }

        if (ackIds.length > 0) {
          await ackPendingTelegramUpdates(ackIds);
        }
      } catch {
        // Silent background sync
      }
    }, 6000);

    return () => window.clearInterval(timer);
  }, [user, integrations?.telegramMode]);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setErrorBanner(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Sign-in failed. Please try again.';
      setErrorBanner(message);
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    setErrorBanner(null);
    try {
      await signOut(auth);
      notify('Signed out.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to sign out.');
    }
  };

  const handleDiscover = async (query: string) => {
    if (!user || !profile) return;
    setErrorBanner(null);
    const result = await discoverMissions(query, profile);
    const drafts = Array.isArray(result?.drafts) ? result.drafts : [];
    const created: Mission[] = [];
    for (const draft of drafts) {
      const m = await createUserMission(user.uid, {
        ...draft,
        source: 'collective_search',
      });
      created.push(m);
    }
    if (created[0]) {
      setSelectedMissionId(created[0].id);
      setView('pipeline');
    }
    notify(`Discovered and saved ${created.length} Collective.work opportunities.`);
  };

  const handleImport = async (input: { url?: string; brief?: string }) => {
    if (!user || !profile) return;
    setErrorBanner(null);
    const result = await importMission(input, profile);
    if (result?.draft) {
      const created = await createUserMission(user.uid, {
        ...result.draft,
        source: 'url_import',
      });
      setSelectedMissionId(created.id);
      setView('pipeline');
      notify(`Imported "${created.title}".`);
    }
  };

  const handleTailor = async (missionId: string) => {
    if (!user || !profile) return;
    const target = missions.find((m) => m.id === missionId);
    if (!target) return;

    setBusyAction(`tailor:${missionId}`);
    setErrorBanner(null);
    try {
      const { mission: updated, revision } = await tailorMissionCv(target, profile);
      await updateUserMissionRevision(
        user.uid,
        missionId,
        'awaiting_validation',
        revision,
        updated.revisions
      );
      notify(`Prepared tailored CV v${revision.version} for ${profile.fullName}.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to tailor CV.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRevise = async (missionId: string, feedback: string) => {
    if (!user || !profile) return;
    const target = missions.find((m) => m.id === missionId);
    if (!target) return;

    setBusyAction(`revise:${missionId}`);
    setErrorBanner(null);
    try {
      const { mission: updated, revision } = await reviseMissionCv(target, profile, feedback);
      await updateUserMissionRevision(
        user.uid,
        missionId,
        'awaiting_validation',
        revision,
        updated.revisions
      );
      notify(`Updated CV to v${revision.version} with your corrections.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to revise CV.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleValidate = async (missionId: string) => {
    if (!user || !profile) return;
    const target = missions.find((m) => m.id === missionId);
    if (!target) return;

    setBusyAction(`validate:${missionId}`);
    setErrorBanner(null);
    try {
      const { receipt, nextStatus } = await validateAndApplyMission(target, profile);
      await updateUserMissionValidation(user.uid, missionId, nextStatus, receipt);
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
    if (!user || !profile) return;
    const target = missions.find((m) => m.id === missionId);
    if (!target) return;

    setBusyAction(`telegram:${missionId}`);
    setErrorBanner(null);
    try {
      const { receipt } = await sendTelegramAlert(target, profile);
      await updateUserMissionTelegramReceipt(user.uid, missionId, receipt);
      notify(
        receipt.deliveryMode === 'preview_only'
          ? 'Prepared Telegram alert preview & mobile deep link.'
          : `Telegram alert sent for ${profile.fullName}.`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Telegram alert failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSkip = async (missionId: string) => {
    if (!user) return;
    setBusyAction(`skip:${missionId}`);
    setErrorBanner(null);
    try {
      await updateUserMissionValidation(user.uid, missionId, 'skipped');
      notify('Mission marked as skipped.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to skip mission.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDelete = async (missionId: string) => {
    if (!user) return;
    setErrorBanner(null);
    try {
      await deleteUserMission(user.uid, missionId);
      notify('Removed mission from pipeline.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to delete mission.');
    }
  };

  const handleSaveProfile = async (updated: MasterProfile) => {
    if (!user) return;
    setErrorBanner(null);
    await saveUserProfile(user.uid, updated);
    notify('Master Profile saved permanently to your cloud workspace.');
  };

  const handleProfileImported = async (imported: MasterProfile) => {
    if (!user) return;
    setErrorBanner(null);
    await saveUserProfile(user.uid, imported);
    notify(`Imported and saved ${imported.fullName}'s Master Profile permanently.`);
  };

  // Auth boot loading state
  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F8FAFC] px-4 text-[#0F172A]">
        <div className="flex items-center gap-2.5 text-sm font-medium text-[#475569]">
          <Loader2 className="h-4 w-4 animate-spin text-[#1D4ED8]" aria-hidden="true" />
          <span>Connecting to MissionDesk…</span>
        </div>
      </div>
    );
  }

  // Signed-out editorial sign-in gate
  if (!user) {
    return (
      <div className="flex min-h-screen flex-col bg-[#F8FAFC] text-[#0F172A]">
        <header className="border-b border-[#E2E8F0] bg-white">
          <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
            <span className="font-display text-lg font-bold tracking-tight text-[#0F172A]">
              MissionDesk
            </span>
            <span className="font-mono text-xs text-[#64748B]">Private Freelance Workspace</span>
          </div>
        </header>

        <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-12">
          <div className="rounded-xl border border-[#E2E8F0] bg-white p-7 sm:p-8">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-[#1D4ED8]">
              <Lock className="h-5 w-5" aria-hidden="true" />
            </div>

            <h1 className="mt-5 font-display text-2xl font-bold tracking-tight text-[#0F172A]">
              Sign in to MissionDesk
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-[#475569]">
              Your Master Data Engineer profile, Collective.work pipeline, and tailored PDF CVs are
              stored permanently in your private cloud database and synced with your Telegram alerts.
            </p>

            {errorBanner && (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#B91C1C]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{errorBanner}</span>
              </div>
            )}

            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={signingIn}
              className="mt-6 inline-flex min-h-[44px] w-full items-center justify-center gap-2.5 rounded-lg bg-[#1D4ED8] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-60"
            >
              {signingIn ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Signing in…
                </>
              ) : (
                'Sign in with Google'
              )}
            </button>

            <p className="mt-4 text-xs leading-relaxed text-[#64748B]">
              Single-owner access: only your verified Google account can read or update your profile
              and missions.
            </p>
          </div>
        </main>
      </div>
    );
  }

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

        {loadingWorkspace || !profile ? (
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
              <MasterProfileView
                profile={profile}
                userEmail={user.email ?? ''}
                onSave={handleSaveProfile}
                onImported={handleProfileImported}
                onSignOut={handleSignOut}
              />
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
