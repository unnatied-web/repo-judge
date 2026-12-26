'use client';

import type { FormEvent, ReactNode, RefObject } from 'react';
import { ArrowRight, Loader2, Scale, Search } from 'lucide-react';

export type AuditMode = 'single' | 'compare';

interface AuditCommandBarProps {
  mode: AuditMode;
  repoUrl: string;
  compareLeftUrl: string;
  compareRightUrl: string;
  includeAI: boolean;
  loading: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  onModeChange: (nextMode: AuditMode) => void;
  onRepoUrlChange: (value: string) => void;
  onCompareLeftChange: (value: string) => void;
  onCompareRightChange: (value: string) => void;
  onIncludeAIChange: (value: boolean) => void;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  onSampleClick: () => void;
}

const TEXT_INPUT_CLASS =
  'w-full rounded-md border border-[var(--border-default)] bg-[var(--bg-inset)] py-2 font-mono text-sm text-[var(--fg-default)] placeholder:text-[var(--fg-subtle)] focus:border-[var(--accent-emphasis)] focus:ring-2 focus:ring-[var(--accent-subtle)] focus:outline-none disabled:opacity-60';

function tabClass(active: boolean): string {
  return active
    ? 'border border-[var(--border-default)] bg-[var(--bg-canvas)] text-[var(--fg-default)]'
    : 'text-[var(--fg-muted)] hover:text-[var(--fg-default)]';
}

function SubmitButton({
  loading,
  disabled,
  loadingLabel,
  idleLabel,
  icon,
}: {
  loading: boolean;
  disabled: boolean;
  loadingLabel: string;
  idleLabel: string;
  icon: ReactNode;
}) {
  return (
    <button
      type="submit"
      disabled={disabled}
      className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md border px-4 py-2 text-sm font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
      style={{
        backgroundColor: 'var(--btn-primary-bg)',
        borderColor: 'var(--btn-primary-border)',
      }}
    >
      {loading ? (
        <>
          <Loader2 className="h-4 w-4 animate-spin" />
          {loadingLabel}
        </>
      ) : (
        <>
          {idleLabel}
          {icon}
        </>
      )}
    </button>
  );
}

export default function AuditCommandBar({
  mode,
  repoUrl,
  compareLeftUrl,
  compareRightUrl,
  includeAI,
  loading,
  inputRef,
  onModeChange,
  onRepoUrlChange,
  onCompareLeftChange,
  onCompareRightChange,
  onIncludeAIChange,
  onSubmit,
  onSampleClick,
}: AuditCommandBarProps) {
  return (
    <section className="mb-6 overflow-hidden rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-default)] bg-[var(--bg-subtle)] px-4 py-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onModeChange('single')}
            className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${tabClass(
              mode === 'single'
            )}`}
          >
            Single Audit
          </button>
          <button
            type="button"
            onClick={() => onModeChange('compare')}
            className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition ${tabClass(
              mode === 'compare'
            )}`}
          >
            <Scale className="h-3.5 w-3.5" />
            Compare 2 Repos
          </button>
        </div>

        <button
          type="button"
          onClick={onSampleClick}
          disabled={loading}
          className="font-mono text-xs text-[var(--accent-fg)] hover:underline disabled:opacity-50"
        >
          {mode === 'compare'
            ? 'Try sample comparison'
            : 'Try unnatied-web/repo-judge'}
        </button>
      </div>

      <form onSubmit={onSubmit} className="p-4">
        {mode === 'single' ? (
          <>
            <div className="flex flex-col gap-2.5 sm:flex-row">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--fg-subtle)]" />
                <input
                  ref={inputRef}
                  id="repo-url"
                  type="text"
                  value={repoUrl}
                  onChange={(e) => onRepoUrlChange(e.target.value)}
                  placeholder="https://github.com/owner/repo  or  owner/repo"
                  disabled={loading}
                  className={`${TEXT_INPUT_CLASS} pr-10 pl-9`}
                />
                <kbd className="pointer-events-none absolute top-1/2 right-2.5 hidden -translate-y-1/2 rounded border border-[var(--border-default)] bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--fg-muted)] sm:inline-block">
                  /
                </kbd>
              </div>

              <SubmitButton
                loading={loading}
                disabled={loading || !repoUrl.trim()}
                loadingLabel="Auditing..."
                idleLabel="Audit repository"
                icon={<ArrowRight className="h-4 w-4" />}
              />
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--fg-muted)]">
              <label className="inline-flex cursor-pointer items-center gap-2 select-none">
                <input
                  type="checkbox"
                  checked={includeAI}
                  onChange={(e) => onIncludeAIChange(e.target.checked)}
                  disabled={loading}
                  className="h-3.5 w-3.5 rounded border-[var(--border-default)]"
                  style={{ accentColor: 'var(--btn-primary-bg)' }}
                />
                <span className="text-[var(--fg-default)]">
                  Include AI recruiter verdict
                </span>
              </label>

              <span className="font-mono text-[11px] text-[var(--fg-subtle)]">
                Supports .ts · .tsx · .js · .jsx · .py · .java
              </span>
            </div>
          </>
        ) : (
          <div className="space-y-2.5">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <input
                ref={inputRef}
                type="text"
                value={compareLeftUrl}
                onChange={(e) => onCompareLeftChange(e.target.value)}
                placeholder="Repo A: owner/repo or GitHub URL"
                disabled={loading}
                className={`${TEXT_INPUT_CLASS} px-3`}
              />
              <input
                type="text"
                value={compareRightUrl}
                onChange={(e) => onCompareRightChange(e.target.value)}
                placeholder="Repo B: owner/repo or GitHub URL"
                disabled={loading}
                className={`${TEXT_INPUT_CLASS} px-3`}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-[11px] text-[var(--fg-subtle)]">
                Runs static DSA, OSV.dev CVEs, and commit intelligence in parallel
              </span>
              <SubmitButton
                loading={loading}
                disabled={
                  loading || !compareLeftUrl.trim() || !compareRightUrl.trim()
                }
                loadingLabel="Comparing..."
                idleLabel="Compare repositories"
                icon={<Scale className="h-4 w-4" />}
              />
            </div>
          </div>
        )}
      </form>
    </section>
  );
}
