import { useEffect, useState } from 'react';
import { Globe, Link2, Loader2, Search, X } from 'lucide-react';

interface ScanImportModalProps {
  open: boolean;
  initialMode?: 'discover' | 'import';
  onClose: () => void;
  onDiscover: (query: string) => Promise<void>;
  onImport: (input: { url?: string; brief?: string }) => Promise<void>;
}

const PRESET_QUERIES = [
  'Senior Data Engineer AWS PySpark Iceberg Paris Freelance',
  'Data Platform Engineer GCP BigQuery dbt Terraform Remote',
  'Lead Data Engineer Airflow Snowflake Kafka Freelance France',
];

export function ScanImportModal({
  open,
  initialMode = 'discover',
  onClose,
  onDiscover,
  onImport,
}: ScanImportModalProps) {
  const [mode, setMode] = useState<'discover' | 'import'>(initialMode);
  const [query, setQuery] = useState(PRESET_QUERIES[0]);
  const [url, setUrl] = useState('');
  const [brief, setBrief] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setMode(initialMode);
      setError(null);
    }
  }, [open, initialMode]);

  if (!open) return null;

  const handleDiscoverSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await onDiscover(query);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Discovery failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!url.trim() && !brief.trim()) {
      setError('Paste a Collective.work mission URL or mission description.');
      return;
    }
    setBusy(true);
    try {
      await onImport({ url: url.trim() || undefined, brief: brief.trim() || undefined });
      setUrl('');
      setBrief('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#0F172A]/45 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="scan-modal-title"
    >
      <div className="w-full max-w-xl rounded-t-2xl border border-[#E2E8F0] bg-white p-5 shadow-xl sm:rounded-2xl sm:p-6">
        <div className="flex items-start justify-between gap-4 border-b border-[#E2E8F0] pb-4">
          <div>
            <h2 id="scan-modal-title" className="text-lg font-bold text-[#0F172A]">
              Source Collective.work Missions
            </h2>
            <p className="mt-1 text-xs text-[#64748B]">
              Run a live web-grounded scan or import a specific Collective.work mission URL directly.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close modal"
            className="flex h-10 w-10 items-center justify-center rounded-lg text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#0F172A]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Mode Selector */}
        <div className="mt-4 grid grid-cols-2 gap-1 rounded-lg bg-[#F1F5F9] p-1">
          <button
            type="button"
            onClick={() => {
              setMode('discover');
              setError(null);
            }}
            className={`inline-flex min-h-[40px] items-center justify-center gap-2 rounded-md px-3 text-xs font-medium ${
              mode === 'discover'
                ? 'bg-white text-[#0F172A] shadow-xs'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <Globe className="h-3.5 w-3.5" aria-hidden="true" />
            Live Collective.work Scan
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('import');
              setError(null);
            }}
            className={`inline-flex min-h-[40px] items-center justify-center gap-2 rounded-md px-3 text-xs font-medium ${
              mode === 'import'
                ? 'bg-white text-[#0F172A] shadow-xs'
                : 'text-[#475569] hover:text-[#0F172A]'
            }`}
          >
            <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
            Import URL or Brief
          </button>
        </div>

        {error && (
          <div className="mt-4 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#B91C1C]">
            {error}
          </div>
        )}

        {mode === 'discover' ? (
          <form onSubmit={handleDiscoverSubmit} className="mt-4 space-y-4">
            <div>
              <label htmlFor="discover-query" className="block text-xs font-medium text-[#0F172A]">
                Search Focus (Stack, Role & Location)
              </label>
              <input
                id="discover-query"
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="e.g., Senior Data Engineer AWS dbt Airflow Paris"
                className="mt-1.5 w-full rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>

            <div>
              <div className="text-xs text-[#64748B]">Quick Search Templates</div>
              <div className="mt-2 flex flex-col gap-1.5">
                {PRESET_QUERIES.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setQuery(preset)}
                    className="min-h-[38px] rounded-lg border border-[#E2E8F0] px-3 py-2 text-left text-xs text-[#334155] hover:border-[#CBD5E1] hover:bg-[#F8FAFC]"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 border-t border-[#E2E8F0] pt-4">
              <button
                type="button"
                onClick={onClose}
                disabled={busy}
                className="min-h-[42px] rounded-lg px-4 py-2 text-xs font-medium text-[#475569] hover:bg-[#F1F5F9]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#1D4ED8] px-5 py-2 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:opacity-60"
              >
                {busy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    Scanning Collective.work…
                  </>
                ) : (
                  <>
                    <Search className="h-4 w-4" aria-hidden="true" />
                    Run Grounded Scan
                  </>
                )}
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleImportSubmit} className="mt-4 space-y-4">
            <div>
              <label htmlFor="import-url" className="block text-xs font-medium text-[#0F172A]">
                Collective.work Mission URL
              </label>
              <input
                id="import-url"
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://www.collective.work/..."
                className="mt-1.5 w-full rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="import-brief" className="block text-xs font-medium text-[#0F172A]">
                Mission Brief (Optional if URL is public; recommended for logged-in pages)
              </label>
              <textarea
                id="import-brief"
                rows={4}
                value={brief}
                onChange={(e) => setBrief(e.target.value)}
                placeholder="Paste the role description, required stack, TJM budget, and hybrid/remote terms…"
                className="mt-1.5 w-full rounded-lg border border-[#CBD5E1] bg-white px-3.5 py-2.5 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#1D4ED8] focus:outline-none"
              />
            </div>

            <div className="flex items-center justify-end gap-3 border-t border-[#E2E8F0] pt-4">
              <button
                type="button"
                onClick={onClose}
                disabled={busy}
                className="min-h-[42px] rounded-lg px-4 py-2 text-xs font-medium text-[#475569] hover:bg-[#F1F5F9]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#1D4ED8] px-5 py-2 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:opacity-60"
              >
                {busy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    Extracting & Scoring…
                  </>
                ) : (
                  <>
                    <Link2 className="h-4 w-4" aria-hidden="true" />
                    Import Mission
                  </>
                )}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
