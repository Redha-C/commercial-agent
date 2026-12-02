import { useMemo, useState } from 'react';
import { Check, Copy, Download, FileCode2, Server } from 'lucide-react';
import type { IntegrationStatus, VpsEnvironment } from '../shared/types';
import { buildVpsBlueprintFiles, downloadVpsKitZip } from '../utils/vpsBlueprints';

interface VpsKitViewProps {
  integrations: IntegrationStatus | null;
}

export function VpsKitView({ integrations }: VpsKitViewProps) {
  const [environment, setEnvironment] = useState<VpsEnvironment>('staging');
  const [selectedFileIndex, setSelectedFileIndex] = useState(0);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);
  const [exportingZip, setExportingZip] = useState(false);

  const appBaseUrl = integrations?.appBaseUrl || window.location.origin;

  const files = useMemo(
    () => buildVpsBlueprintFiles(environment, appBaseUrl),
    [environment, appBaseUrl]
  );

  const activeFile = files[selectedFileIndex] ?? files[0];

  const handleCopyFile = async () => {
    if (!activeFile) return;
    try {
      await navigator.clipboard.writeText(activeFile.content);
      setCopiedPath(activeFile.path);
      setTimeout(() => setCopiedPath(null), 1800);
    } catch {
      // Ignore if clipboard blocked
    }
  };

  const handleDownloadZip = async () => {
    setExportingZip(true);
    try {
      await downloadVpsKitZip(appBaseUrl);
    } finally {
      setExportingZip(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & ZIP Download */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E2E8F0] pb-4">
        <div className="max-w-2xl">
          <h1 className="text-xl font-bold tracking-tight text-[#0F172A]">
            Two-Environment VPS Deployment Kit
          </h1>
          <p className="mt-1 text-sm leading-relaxed text-[#475569]">
            Run the bootstrap control plane today while landing your next mission, then graduate seamlessly onto an Ubuntu VPS with isolated Staging (Playwright dry-run screenshots) and Production (live Collective.work apply) containers.
          </p>
        </div>

        <button
          type="button"
          onClick={handleDownloadZip}
          disabled={exportingZip}
          className="inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-lg bg-[#1D4ED8] px-5 py-2.5 text-xs font-semibold text-white hover:bg-[#1E40AF] disabled:opacity-60"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          {exportingZip ? 'Packaging ZIP…' : 'Download Staging + Prod Kit (.zip)'}
        </button>
      </div>

      {/* Rollout Architecture Comparison */}
      <section className="grid gap-0 divide-y divide-[#E2E8F0] rounded-xl border border-[#E2E8F0] bg-white md:grid-cols-3 md:divide-x md:divide-y-0">
        <div className="p-5">
          <div className="font-mono text-xs font-semibold text-[#1D4ED8]">01. Bootstrap (Active Here)</div>
          <h2 className="mt-1.5 text-sm font-semibold text-[#0F172A]">
            Immediate Commercial Velocity
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-[#475569]">
            Grounded Collective.work search, tailored ATS PDF CV generation, diff verification, Telegram bot alerts, and mobile validation work immediately with zero server setup.
          </p>
          <div className="mt-3 text-xs text-[#64748B]">
            Telegram:{' '}
            <span className="font-mono text-[#0F172A]">
              {integrations?.telegramMode ?? 'preview_only'}
            </span>
          </div>
        </div>

        <div className="p-5">
          <div className="font-mono text-xs font-semibold text-[#B45309]">02. VPS Staging (DRY_RUN=true)</div>
          <h2 className="mt-1.5 text-sm font-semibold text-[#0F172A]">
            Playwright Dry-Run Proof
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-[#475569]">
            Isolated Docker stack on your VPS. Opens Collective.work with your saved login state, fills your pitch, and captures a full-page verification screenshot without clicking Submit.
          </p>
          <div className="mt-3 text-xs text-[#64748B]">
            Safety Gate: <span className="font-mono text-[#0F172A]">HMAC-SHA256 + Dry-Run</span>
          </div>
        </div>

        <div className="p-5">
          <div className="font-mono text-xs font-semibold text-[#15803D]">03. VPS Production (DRY_RUN=false)</div>
          <h2 className="mt-1.5 text-sm font-semibold text-[#0F172A]">
            Hands-Free Apply After Phone Tap
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-[#475569]">
            Dedicated production network and Caddy TLS proxy. Triggered strictly after you click “Validate before applying” on your phone—never auto-applies without approval.
          </p>
          <div className="mt-3 text-xs text-[#64748B]">
            Worker Status:{' '}
            <span className="font-mono text-[#0F172A]">
              {integrations?.vpsWorkerConfigured
                ? `Connected (${integrations.vpsEnvironment})`
                : 'Not yet linked'}
            </span>
          </div>
        </div>
      </section>

      {/* Environment Toggle + Blueprint File Browser */}
      <section className="overflow-hidden rounded-xl border border-[#E2E8F0] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] px-5 py-3.5">
          <div className="flex items-center gap-1 rounded-lg bg-[#F1F5F9] p-1">
            <button
              type="button"
              onClick={() => {
                setEnvironment('staging');
                setSelectedFileIndex(0);
              }}
              className={`min-h-[36px] whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-medium ${
                environment === 'staging'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              Staging Environment (Dry-Run)
            </button>
            <button
              type="button"
              onClick={() => {
                setEnvironment('production');
                setSelectedFileIndex(0);
              }}
              className={`min-h-[36px] whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-medium ${
                environment === 'production'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              Production Environment (Live Apply)
            </button>
          </div>

          <div className="flex items-center gap-2 text-xs text-[#64748B]">
            <Server className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Ubuntu 24.04 · Docker Compose · Playwright Chromium</span>
          </div>
        </div>

        <div className="grid lg:grid-cols-12">
          {/* File Tabs */}
          <div className="border-b border-[#E2E8F0] bg-[#F8FAFC] lg:col-span-4 lg:border-b-0 lg:border-r">
            <ul className="divide-y divide-[#E2E8F0]">
              {files.map((file, idx) => {
                const selected = idx === selectedFileIndex;
                return (
                  <li key={file.path}>
                    <button
                      type="button"
                      onClick={() => setSelectedFileIndex(idx)}
                      className={`w-full px-4 py-3.5 text-left ${
                        selected ? 'bg-white' : 'hover:bg-white/60'
                      }`}
                    >
                      <div className="flex items-center gap-2 font-mono text-xs font-semibold text-[#0F172A]">
                        <FileCode2
                          className={`h-3.5 w-3.5 shrink-0 ${
                            selected ? 'text-[#1D4ED8]' : 'text-[#64748B]'
                          }`}
                          aria-hidden="true"
                        />
                        <span className="truncate">{file.path}</span>
                      </div>
                      <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[#64748B]">
                        {file.description}
                      </p>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          {/* Code Viewer */}
          <div className="flex flex-col lg:col-span-8">
            <div className="flex items-center justify-between gap-3 border-b border-[#E2E8F0] px-5 py-3">
              <span className="font-mono text-xs font-semibold text-[#0F172A]">
                {activeFile.path}
              </span>
              <button
                type="button"
                onClick={handleCopyFile}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#CBD5E1] bg-white px-3 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC]"
              >
                {copiedPath === activeFile.path ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#15803D]" aria-hidden="true" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5 text-[#475569]" aria-hidden="true" />
                    Copy File
                  </>
                )}
              </button>
            </div>
            <pre className="max-h-[540px] overflow-auto bg-[#0F172A] p-5 font-mono text-xs leading-relaxed text-[#E2E8F0]">
              <code>{activeFile.content}</code>
            </pre>
          </div>
        </div>
      </section>
    </div>
  );
}
