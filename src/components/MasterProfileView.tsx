import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  FileUp,
  Loader2,
  LogOut,
  Plus,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { ExperienceItem, MasterProfile } from '../shared/types';
import { importProfileFromCv } from '../utils/api';

interface MasterProfileViewProps {
  profile: MasterProfile;
  userEmail?: string;
  onSave: (updated: MasterProfile) => Promise<void>;
  onImported?: (imported: MasterProfile) => Promise<void>;
  onSignOut?: () => Promise<void>;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.readAsDataURL(file);
  });
}

export function MasterProfileView({
  profile,
  userEmail,
  onSave,
  onImported,
  onSignOut,
}: MasterProfileViewProps) {
  const [draft, setDraft] = useState<MasterProfile>(profile);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Existing CV importer state
  const [showImporter, setShowImporter] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [pastedCvText, setPastedCvText] = useState('');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [prefilledNotice, setPrefilledNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setDraft(profile);
  }, [profile]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    if (!draft.fullName.trim()) {
      setSaveError('Full name is required before saving.');
      return;
    }
    setSaving(true);
    try {
      await onSave(draft);
      setPrefilledNotice(null);
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2200);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to save Master Profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setImportError(null);
    const file = e.target.files?.[0] ?? null;
    if (!file) {
      setSelectedFile(null);
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setImportError('File is too large. Maximum supported CV size is 5 MB.');
      setSelectedFile(null);
      return;
    }
    setSelectedFile(file);
  };

  const handleRunCvImport = async () => {
    setImportError(null);
    if (!selectedFile && !pastedCvText.trim()) {
      setImportError('Select a PDF/text CV file or paste your CV text first.');
      return;
    }

    setImporting(true);
    try {
      let payload: { fileBase64?: string; mimeType?: string; rawText?: string };
      if (selectedFile) {
        const nameLower = selectedFile.name.toLowerCase();
        const mimeType =
          selectedFile.type === 'application/pdf' || nameLower.endsWith('.pdf')
            ? 'application/pdf'
            : nameLower.endsWith('.md')
              ? 'text/markdown'
              : 'text/plain';
        const fileBase64 = await readFileAsBase64(selectedFile);
        payload = { fileBase64, mimeType };
      } else {
        payload = { rawText: pastedCvText.trim() };
      }

      const { profile: extracted } = await importProfileFromCv(payload, draft);
      setDraft(extracted);
      if (onImported) {
        await onImported(extracted);
      }
      setShowImporter(false);
      setSelectedFile(null);
      setPastedCvText('');
      setPrefilledNotice(
        `Imported and permanently saved ${extracted.experiences.length} missions and ${extracted.skillGroups.length} skill groups from your CV. Fine-tune your TJM or details below anytime.`
      );
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Unable to extract profile from CV.');
    } finally {
      setImporting(false);
    }
  };

  const updateExperience = (index: number, patch: Partial<ExperienceItem>) => {
    setDraft((prev) => ({
      ...prev,
      experiences: prev.experiences.map((exp, idx) => (idx === index ? { ...exp, ...patch } : exp)),
    }));
  };

  const addExperience = () => {
    setDraft((prev) => ({
      ...prev,
      experiences: [
        {
          id: `exp-${Date.now()}`,
          role: 'Senior Freelance Data Engineer',
          client: 'Client Name',
          period: '2024 – 2025',
          location: 'Paris / Remote',
          stack: ['Python', 'SQL', 'dbt', 'Airflow'],
          bullets: ['Delivered production data pipelines with measurable SLA and cost improvements.'],
        },
        ...prev.experiences,
      ],
    }));
  };

  const removeExperience = (index: number) => {
    setDraft((prev) => ({
      ...prev,
      experiences: prev.experiences.filter((_, idx) => idx !== index),
    }));
  };

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-6">
      {saveError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-xs text-[#B91C1C]"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{saveError}</span>
          </div>
          <button
            type="button"
            onClick={() => setSaveError(null)}
            aria-label="Dismiss save error"
            className="text-[#B91C1C] hover:opacity-75"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E2E8F0] pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#0F172A]">
            Master Data Engineer Profile
          </h1>
          <p className="mt-1 text-xs text-[#64748B]">
            Canonical source of truth synced permanently to Firestore{userEmail ? ` (${userEmail})` : ''}—every tailored CV and Telegram PDF is grounded in these facts.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {onSignOut && (
            <button
              type="button"
              onClick={() => void onSignOut()}
              className="inline-flex min-h-[42px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#E2E8F0] bg-white px-3.5 py-2 text-xs font-medium text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A]"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              Sign Out
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setShowImporter((prev) => !prev);
              setImportError(null);
            }}
            className="inline-flex min-h-[42px] items-center gap-2 whitespace-nowrap rounded-lg border border-[#CBD5E1] bg-white px-4 py-2 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
          >
            <FileUp className="h-4 w-4 text-[#1D4ED8]" aria-hidden="true" />
            Import Existing CV
          </button>

          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-[42px] items-center gap-2 whitespace-nowrap rounded-lg bg-[#1D4ED8] px-5 py-2 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-60"
          >
            {saving ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                Saving Profile…
              </>
            ) : savedNotice ? (
              <>
                <Check className="h-4 w-4" aria-hidden="true" />
                Profile Saved
              </>
            ) : (
              <>
                <Save className="h-4 w-4" aria-hidden="true" />
                Save Master Profile
              </>
            )}
          </button>
        </div>
      </div>

      {/* Collapsible CV Import Panel */}
      {showImporter && (
        <section className="rounded-xl border border-[#CBD5E1] bg-white p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3 border-b border-[#E2E8F0] pb-3.5">
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">
                Pre-fill Master Profile from Existing CV
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B]">
                Upload your current PDF, TXT, or Markdown CV—or paste the text below. Everything is extracted into editable fields for you to verify before saving.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowImporter(false)}
              disabled={importing}
              aria-label="Close CV importer"
              className="flex h-9 w-9 items-center justify-center rounded-lg text-[#64748B] hover:bg-[#F1F5F9]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {importError && (
            <div
              role="alert"
              className="mt-4 flex items-center gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#B91C1C]"
            >
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{importError}</span>
            </div>
          )}

          <div className="mt-4 grid gap-5 lg:grid-cols-12">
            {/* File Upload Zone */}
            <div className="lg:col-span-5">
              <label className="block text-xs font-medium text-[#0F172A]">
                Upload PDF / TXT / Markdown CV (max 5 MB)
              </label>
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
                onChange={handleFileChange}
                className="sr-only"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="mt-2 flex min-h-[124px] w-full flex-col items-center justify-center rounded-xl border border-dashed border-[#94A3B8] bg-[#F8FAFC] px-4 py-5 text-center hover:border-[#1D4ED8] hover:bg-[#EFF6FF]/40"
              >
                <Upload className="h-5 w-5 text-[#1D4ED8]" aria-hidden="true" />
                <span className="mt-2 text-xs font-semibold text-[#0F172A]">
                  {selectedFile ? selectedFile.name : 'Choose a CV file from your device'}
                </span>
                <span className="mt-1 font-mono text-[11px] text-[#64748B] tabular-nums">
                  {selectedFile
                    ? `${(selectedFile.size / 1024).toFixed(0)} KB · Click to replace`
                    : 'PDF, TXT, or MD · Parsed server-side'}
                </span>
              </button>
              {selectedFile && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedFile(null);
                    if (fileInputRef.current) fileInputRef.current.value = '';
                  }}
                  className="mt-2 text-xs font-medium text-[#64748B] hover:text-[#B91C1C]"
                >
                  Clear selected file
                </button>
              )}
            </div>

            {/* Or Paste Raw CV Text */}
            <div className="lg:col-span-7">
              <label htmlFor="paste-cv-text" className="block text-xs font-medium text-[#0F172A]">
                Or Paste CV Text Directly
              </label>
              <textarea
                id="paste-cv-text"
                rows={5}
                value={pastedCvText}
                onChange={(e) => {
                  setPastedCvText(e.target.value);
                  if (e.target.value.trim()) setSelectedFile(null);
                }}
                placeholder="Paste your LinkedIn profile text, Markdown resume, or plain-text CV here…"
                className="mt-2 w-full rounded-xl border border-[#CBD5E1] bg-white p-3 text-xs leading-relaxed text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-end gap-2.5 border-t border-[#E2E8F0] pt-4">
            <button
              type="button"
              onClick={() => setShowImporter(false)}
              disabled={importing}
              className="min-h-[40px] rounded-lg px-4 py-2 text-xs font-medium text-[#475569] hover:bg-[#F1F5F9]"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleRunCvImport}
              disabled={importing || (!selectedFile && !pastedCvText.trim())}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-[#0F172A] px-5 py-2 text-xs font-semibold text-white hover:bg-[#1E293B] disabled:opacity-50"
            >
              {importing ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Extracting Profile from CV…
                </>
              ) : (
                <>
                  <FileUp className="h-4 w-4" aria-hidden="true" />
                  Extract & Pre-fill Profile
                </>
              )}
            </button>
          </div>
        </section>
      )}

      {/* Post-import Review Reminder */}
      {prefilledNotice && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] px-4 py-3 text-xs text-[#1E3A8A]">
          <span>{prefilledNotice}</span>
          <button
            type="submit"
            disabled={saving}
            className="shrink-0 whitespace-nowrap rounded-lg bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1E40AF]"
          >
            Save Now
          </button>
        </div>
      )}

      {/* Identity & Commercial Terms */}
      <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 sm:p-6">
        <h2 className="text-sm font-semibold text-[#0F172A]">Identity & Commercial Terms</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="block text-xs font-medium text-[#475569]">Full Name</label>
            <input
              type="text"
              required
              value={draft.fullName}
              onChange={(e) => setDraft({ ...draft, fullName: e.target.value })}
              className="mt-1.5 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-[#475569]">Headline</label>
            <input
              type="text"
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              className="mt-1.5 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#475569]">Email</label>
            <input
              type="text"
              inputMode="email"
              value={draft.email}
              onChange={(e) => setDraft({ ...draft, email: e.target.value })}
              className="mt-1.5 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#475569]">Phone</label>
            <input
              type="text"
              value={draft.phone}
              onChange={(e) => setDraft({ ...draft, phone: e.target.value })}
              className="mt-1.5 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 font-mono text-sm text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#475569]">Location</label>
            <input
              type="text"
              value={draft.location}
              onChange={(e) => setDraft({ ...draft, location: e.target.value })}
              className="mt-1.5 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#475569]">Target TJM (€/day)</label>
            <input
              type="number"
              value={draft.targetTjm}
              onChange={(e) => setDraft({ ...draft, targetTjm: Number(e.target.value) || 0 })}
              className="mt-1.5 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 font-mono text-sm text-[#0F172A] tabular-nums focus:border-[#1D4ED8] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#475569]">Minimum TJM (€/day)</label>
            <input
              type="number"
              value={draft.minTjm}
              onChange={(e) => setDraft({ ...draft, minTjm: Number(e.target.value) || 0 })}
              className="mt-1.5 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 font-mono text-sm text-[#0F172A] tabular-nums focus:border-[#1D4ED8] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#475569]">Availability</label>
            <input
              type="text"
              value={draft.availability}
              onChange={(e) => setDraft({ ...draft, availability: e.target.value })}
              className="mt-1.5 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-[#475569]">Remote / Hybrid Policy</label>
            <input
              type="text"
              value={draft.remotePreference}
              onChange={(e) => setDraft({ ...draft, remotePreference: e.target.value })}
              className="mt-1.5 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#475569]">Languages</label>
            <input
              type="text"
              value={draft.languages}
              onChange={(e) => setDraft({ ...draft, languages: e.target.value })}
              className="mt-1.5 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none"
            />
          </div>
        </div>

        <div className="mt-4">
          <label className="block text-xs font-medium text-[#475569]">Baseline Executive Summary</label>
          <textarea
            rows={3}
            value={draft.summary}
            onChange={(e) => setDraft({ ...draft, summary: e.target.value })}
            className="mt-1.5 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm leading-relaxed text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none"
          />
        </div>
      </section>

      {/* Technical Stack Groups */}
      <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 sm:p-6">
        <h2 className="text-sm font-semibold text-[#0F172A]">Technical Stack Categories</h2>
        <p className="mt-1 text-xs text-[#64748B]">
          Comma-separated skills per domain. The CV agent automatically reorders these to match each Collective.work role.
        </p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          {draft.skillGroups.map((group, idx) => (
            <div key={idx} className="space-y-1.5">
              <input
                type="text"
                value={group.category}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    skillGroups: prev.skillGroups.map((g, i) =>
                      i === idx ? { ...g, category: e.target.value } : g
                    ),
                  }))
                }
                className="w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 text-xs font-semibold text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none"
              />
              <textarea
                rows={2}
                value={group.items.join(', ')}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    skillGroups: prev.skillGroups.map((g, i) =>
                      i === idx
                        ? {
                            ...g,
                            items: e.target.value
                              .split(',')
                              .map((s) => s.trim())
                              .filter(Boolean),
                          }
                        : g
                    ),
                  }))
                }
                className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs text-[#334155] focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
          ))}
        </div>
      </section>

      {/* Freelance Mission History */}
      <section className="rounded-xl border border-[#E2E8F0] bg-white p-5 sm:p-6">
        <div className="flex items-center justify-between gap-3 border-b border-[#E2E8F0] pb-3">
          <div>
            <h2 className="text-sm font-semibold text-[#0F172A]">Freelance & Engineering Missions</h2>
            <p className="mt-0.5 text-xs text-[#64748B]">
              One achievement per line in the impact bullets box.
            </p>
          </div>
          <button
            type="button"
            onClick={addExperience}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC]"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Add Mission
          </button>
        </div>

        <div className="divide-y divide-[#E2E8F0]">
          {draft.experiences.map((exp, idx) => (
            <div key={exp.id} className="space-y-3 py-5 first:pt-4 last:pb-0">
              <div className="flex items-start justify-between gap-3">
                <div className="grid flex-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  <input
                    type="text"
                    value={exp.role}
                    onChange={(e) => updateExperience(idx, { role: e.target.value })}
                    placeholder="Role Title"
                    className="rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm font-medium text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={exp.client}
                    onChange={(e) => updateExperience(idx, { client: e.target.value })}
                    placeholder="Client / Company"
                    className="rounded-lg border border-[#CBD5E1] px-3 py-2 text-sm text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={exp.period}
                    onChange={(e) => updateExperience(idx, { period: e.target.value })}
                    placeholder="Period"
                    className="rounded-lg border border-[#CBD5E1] px-3 py-2 font-mono text-xs text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={exp.location}
                    onChange={(e) => updateExperience(idx, { location: e.target.value })}
                    placeholder="Location"
                    className="rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => removeExperience(idx)}
                  aria-label="Remove mission experience"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-[#94A3B8] hover:bg-[#FEF2F2] hover:text-[#B91C1C]"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>

              <input
                type="text"
                value={exp.stack.join(', ')}
                onChange={(e) =>
                  updateExperience(idx, {
                    stack: e.target.value
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean),
                  })
                }
                placeholder="Stack (comma separated)"
                className="w-full rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] px-3 py-1.5 font-mono text-xs text-[#334155] focus:border-[#1D4ED8] focus:outline-none"
              />

              <textarea
                rows={4}
                value={exp.bullets.join('\n')}
                onChange={(e) =>
                  updateExperience(idx, {
                    bullets: e.target.value.split('\n').filter((line) => line.trim().length > 0),
                  })
                }
                className="w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs leading-relaxed text-[#1E293B] focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>
          ))}
        </div>
      </section>

      {/* Certifications & Education */}
      <section className="grid gap-4 rounded-xl border border-[#E2E8F0] bg-white p-5 sm:grid-cols-2 sm:p-6">
        <div>
          <label className="block text-xs font-semibold text-[#0F172A]">
            Certifications (one per line)
          </label>
          <textarea
            rows={3}
            value={draft.certifications.join('\n')}
            onChange={(e) =>
              setDraft({
                ...draft,
                certifications: e.target.value
                  .split('\n')
                  .map((s) => s.trim())
                  .filter(Boolean),
              })
            }
            className="mt-2 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs leading-relaxed text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-[#0F172A]">Education</label>
          <textarea
            rows={3}
            value={draft.education}
            onChange={(e) => setDraft({ ...draft, education: e.target.value })}
            className="mt-2 w-full rounded-lg border border-[#CBD5E1] px-3 py-2 text-xs leading-relaxed text-[#0F172A] focus:border-[#1D4ED8] focus:outline-none"
          />
        </div>
      </section>
    </form>
  );
}
