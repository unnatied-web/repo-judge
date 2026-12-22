'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  GitBranch,
  Loader2,
  Search,
  Terminal,
  TriangleAlert,
} from 'lucide-react';
import type { AuditReport } from '@/lib/types';
import AuditMetrics from '@/components/AuditMetrics';
import SecurityChecklist from '@/components/SecurityChecklist';
import AIVerdictCard from '@/components/AIVerdictCard';
import DependencyGraph from '@/components/DependencyGraph';

const SAMPLE_REPO = 'https://github.com/unnatied-web/repo-judge';

const PIPELINE_ITEMS = [
  {
    name: '3-Color DFS + Entry-Point BFS',
    detail: 'Maps internal imports to catch circular dependencies and dead orphan files.',
    tag: 'O(V + E)',
  },
  {
    name: 'TypeScript AST + Block Heuristics',
    detail: 'Measures cyclomatic complexity and max nesting depth across TS, JS, Python, and Java.',
    tag: 'O(N)',
  },
  {
    name: 'Max-Heap Top-K Offenders',
    detail: 'Extracts the 3 highest-risk files by complexity, nesting, length, and coupling.',
    tag: 'O(F + K log F)',
  },
  {
    name: 'Rolling-Hash Clone Scanner',
    detail: 'Detects copy-pasted 5-line normalized blocks using Rabin-Karp hashing.',
    tag: 'O(N)',
  },
  {
    name: 'DevSecOps Security & Entropy Gate',
    detail: 'Traces sensitive docs, leaked API keys (Shannon entropy), client bundle leaks, XSS/SQLi, and open zones.',
    tag: 'SAST + H(X)',
  },
  {
    name: 'Commit-Versioned LRU Cache + Cloud AI',
    detail: 'Caches results by owner/repo@sha and generates recruiter reviews via Groq with Gemini fallback.',
    tag: 'O(1) hit',
  },
];

const RUBRIC_TIMELINE = [
  { label: '85 – 100', title: 'Market-Ready', note: 'Clean graph, low complexity, tests & solid README.' },
  { label: '65 – 84', title: 'Resume-Ready', note: 'Solid core structure with minor hygiene or complexity debt.' },
  { label: '40 – 64', title: 'Lacking', note: 'High complexity, clones, missing tests, or import cycles.' },
  { label: '0 – 39', title: 'Total Trash', note: 'Leaked secrets, single-commit dump, or severe structural debt.' },
];

export default function HomePage() {
  const [repoUrl, setRepoUrl] = useState('');
  const [includeAI, setIncludeAI] = useState(true);
  const [lastIncludeAI, setLastIncludeAI] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<AuditReport | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);

  // GitHub-style "/" shortcut to focus the repository input
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) {
        return;
      }
      e.preventDefault();
      inputRef.current?.focus();
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  async function runAudit(urlToAudit: string, withAI: boolean) {
    const trimmed = urlToAudit.trim();
    if (!trimmed) {
      setError('Paste a public GitHub repository URL to start.');
      return;
    }

    setLoading(true);
    setError(null);
    setLastIncludeAI(withAI);

    try {
      const res = await fetch('/api/audit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repoUrl: trimmed,
          includeAI: withAI,
        }),
      });

      const data = (await res.json().catch(() => null)) as
        | (AuditReport & { error?: string })
        | null;

      if (!res.ok) {
        setError(data?.error ?? `Audit failed (HTTP ${res.status}).`);
        return;
      }

      if (!data || typeof data.score !== 'number') {
        setError('Received an unexpected response from /api/audit.');
        return;
      }

      setReport(data);
    } catch {
      setError(
        'Could not reach /api/audit. Please check your connection and try again.'
      );
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void runAudit(repoUrl, includeAI);
  }

  function handleSampleClick() {
    setRepoUrl(SAMPLE_REPO);
    void runAudit(SAMPLE_REPO, includeAI);
  }

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--fg-default)]">
      {/* GitHub-style Top Navigation Bar */}
      <header className="sticky top-0 z-20 border-b border-[var(--border-default)] bg-[var(--bg-inset)]">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-default)] bg-[var(--bg-subtle)] text-[var(--fg-default)]">
              <GitBranch className="h-4 w-4" />
            </span>
            <span className="font-mono text-sm font-semibold tracking-tight text-[var(--fg-default)]">
              RepoJudge
            </span>
            <span
              className="hidden rounded-full border px-2 py-0.5 text-[11px] font-medium sm:inline-block"
              style={{
                backgroundColor: 'var(--success-subtle)',
                borderColor: 'var(--success-border)',
                color: 'var(--success-fg)',
              }}
            >
              Static DSA + Security + AI
            </span>
          </div>

          <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] px-2.5 py-1 font-mono text-[11px] text-[var(--fg-muted)]">
            <Terminal className="h-3.5 w-3.5" />
            100% FOSS
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
        {/* Compact Command & URL Box */}
        <section className="mb-6 overflow-hidden rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-default)] bg-[var(--bg-subtle)] px-4 py-2.5">
            <h1 className="text-sm font-semibold text-[var(--fg-default)]">
              Audit a public GitHub repository
            </h1>
            <button
              type="button"
              onClick={handleSampleClick}
              disabled={loading}
              className="font-mono text-xs text-[var(--accent-fg)] hover:underline disabled:opacity-50"
            >
              Try unnatied-web/repo-judge
            </button>
          </div>

          <form onSubmit={handleSubmit} className="p-4">
            <div className="flex flex-col gap-2.5 sm:flex-row">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--fg-subtle)]" />
                <input
                  ref={inputRef}
                  id="repo-url"
                  type="text"
                  value={repoUrl}
                  onChange={(e) => setRepoUrl(e.target.value)}
                  placeholder="https://github.com/owner/repo  or  owner/repo"
                  disabled={loading}
                  className="w-full rounded-md border border-[var(--border-default)] bg-[var(--bg-inset)] py-2 pr-10 pl-9 font-mono text-sm text-[var(--fg-default)] placeholder:text-[var(--fg-subtle)] focus:border-[var(--accent-emphasis)] focus:ring-2 focus:ring-[var(--accent-subtle)] focus:outline-none disabled:opacity-60"
                />
                <kbd className="pointer-events-none absolute top-1/2 right-2.5 hidden -translate-y-1/2 rounded border border-[var(--border-default)] bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--fg-muted)] sm:inline-block">
                  /
                </kbd>
              </div>

              <button
                type="submit"
                disabled={loading || !repoUrl.trim()}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md border px-4 py-2 text-sm font-semibold text-white transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--btn-primary-bg)',
                  borderColor: 'var(--btn-primary-border)',
                }}
              >
                {loading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Auditing…
                  </>
                ) : (
                  <>
                    Audit repository
                    <ArrowRight className="h-4 w-4" />
                  </>
                )}
              </button>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--fg-muted)]">
              <label className="inline-flex cursor-pointer items-center gap-2 select-none">
                <input
                  type="checkbox"
                  checked={includeAI}
                  onChange={(e) => setIncludeAI(e.target.checked)}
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
          </form>
        </section>

        {/* Error Banner */}
        {error && (
          <div
            className="mb-6 flex items-start gap-2.5 rounded-md border p-3.5 text-sm"
            style={{
              backgroundColor: 'var(--danger-subtle)',
              borderColor: 'var(--danger-border)',
              color: 'var(--danger-fg)',
            }}
          >
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <p>{error}</p>
          </div>
        )}

        {/* Loading, Report, or GitHub-style Overview */}
        {loading && !report ? (
          <div className="rounded-md border border-[var(--border-default)] bg-[var(--bg-subtle)] p-10 text-center">
            <Loader2
              className="mx-auto h-6 w-6 animate-spin"
              style={{ color: 'var(--accent-fg)' }}
            />
            <p className="mt-3 text-sm font-semibold text-[var(--fg-default)]">
              Fetching tree and running static DSA &amp; security checks…
            </p>
            <p className="mt-1 font-mono text-xs text-[var(--fg-muted)]">
              3-color DFS · Entry-point BFS · AST traversal · Rolling hash · DevSecOps Gate
            </p>
          </div>
        ) : report ? (
          <div
            className={`space-y-4 transition-opacity ${
              loading ? 'opacity-60' : 'opacity-100'
            }`}
          >
            <AuditMetrics report={report} />
            <SecurityChecklist security={report.security} />
            <AIVerdictCard
              aiVerdict={report.aiVerdict}
              includeAI={lastIncludeAI}
            />
            <DependencyGraph graph={report.graph} />
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_320px]">
            {/* Left: GitHub Box listing the 6 analysis checks */}
            <section className="overflow-hidden rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)]">
              <div className="flex items-center justify-between border-b border-[var(--border-default)] bg-[var(--bg-subtle)] px-4 py-2.5">
                <h2 className="text-sm font-semibold text-[var(--fg-default)]">
                  Static Analysis &amp; Security Engine
                </h2>
                <span className="font-mono text-xs text-[var(--fg-muted)]">
                  6 analysis modules
                </span>
              </div>

              <ul className="divide-y divide-[var(--border-muted)]">
                {PIPELINE_ITEMS.map((item) => (
                  <li
                    key={item.name}
                    className="flex items-start justify-between gap-4 px-4 py-3"
                  >
                    <div>
                      <p className="text-sm font-semibold text-[var(--fg-default)]">
                        {item.name}
                      </p>
                      <p className="mt-0.5 text-xs text-[var(--fg-muted)]">
                        {item.detail}
                      </p>
                    </div>
                    <span className="shrink-0 rounded-full border border-[var(--border-default)] bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[11px] text-[var(--fg-muted)]">
                      {item.tag}
                    </span>
                  </li>
                ))}
              </ul>
            </section>

            {/* Right: GitHub Changelog-style Scoring Rail */}
            <aside className="rounded-md border border-[var(--border-default)] bg-[var(--bg-canvas)] p-4">
              <h2 className="text-sm font-semibold text-[var(--fg-default)]">
                Scoring tiers
              </h2>
              <ol className="relative mt-4 space-y-4 border-l border-[var(--border-default)] pl-4">
                {RUBRIC_TIMELINE.map((tier) => (
                  <li key={tier.title} className="relative">
                    <span className="absolute top-1.5 -left-[21px] h-2.5 w-2.5 rounded-full border border-[var(--border-default)] bg-[var(--bg-subtle)]" />
                    <p className="font-mono text-[11px] text-[var(--fg-subtle)]">
                      {tier.label}
                    </p>
                    <p className="text-xs font-semibold text-[var(--fg-default)]">
                      {tier.title}
                    </p>
                    <p className="mt-0.5 text-xs text-[var(--fg-muted)]">
                      {tier.note}
                    </p>
                  </li>
                ))}
              </ol>
            </aside>
          </div>
        )}
      </main>
    </div>
  );
}
