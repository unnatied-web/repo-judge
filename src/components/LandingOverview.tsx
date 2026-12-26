const PIPELINE_ITEMS = [
  {
    name: '3-Color DFS + Entry-Point BFS',
    detail:
      'Maps internal imports to catch circular dependencies, orphan files, and symbol-level unused exports.',
    tag: 'O(V + E)',
  },
  {
    name: 'Multi-Language AST + Cognitive Complexity',
    detail:
      'Measures cyclomatic complexity, Sonar-style cognitive complexity, and nesting via TS + WASM Tree-sitter.',
    tag: 'O(N)',
  },
  {
    name: 'Max-Heap Top-K Offenders',
    detail:
      'Extracts the 3 highest-risk files by complexity, nesting, length, and coupling.',
    tag: 'O(F + K log F)',
  },
  {
    name: 'Rolling-Hash Clone Scanner',
    detail:
      'Detects copy-pasted 5-line normalized blocks using Rabin-Karp hashing.',
    tag: 'O(N)',
  },
  {
    name: 'DevSecOps Gate + Transitive CVEs & CI/CD',
    detail:
      'Scans leaked secrets, XSS/SQLi, direct + lockfile OSV.dev CVEs, and GitHub Actions supply-chain flaws.',
    tag: 'SAST + CVE',
  },
  {
    name: '1-Shot Tarball, SARIF 2.1.0 & Sanitized AI',
    detail:
      'Ingests up to 200 files in one archive, exports GitHub Code Scanning SARIF, and shields LLM prompts.',
    tag: 'v3 Engine',
  },
];

const RUBRIC_TIMELINE = [
  {
    label: '85 - 100',
    title: 'Market-Ready',
    note: 'Clean graph, low complexity, tests & solid README.',
  },
  {
    label: '65 - 84',
    title: 'Resume-Ready',
    note: 'Solid core structure with minor hygiene or complexity debt.',
  },
  {
    label: '40 - 64',
    title: 'Lacking',
    note: 'High complexity, clones, missing tests, or import cycles.',
  },
  {
    label: '0 - 39',
    title: 'Total Trash',
    note: 'Leaked secrets, single-commit dump, or severe structural debt.',
  },
];

export default function LandingOverview() {
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_320px]">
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
  );
}
