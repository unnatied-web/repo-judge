# Unnatied's RepoJudge

**Live Demo:** https://repo-judge.vercel.app

Audit any public GitHub repository before putting it on your resume or deploying it. RepoJudge combines custom static analysis algorithms, a deterministic pre-deployment security scanner, an interactive dependency graph, and a cloud AI recruiter verdict.

## Core Analysis Engines

Every audit scans supported source files (`.ts`, `.tsx`, `.js`, `.jsx`, `.py`, `.java`) across five custom DSA engines, a Stage 4 DevSecOps security gate, and repository hygiene checks:

- **Dependency Graph (`src/lib/dsa/directedGraph.ts`)** — Builds an internal import graph, runs 3-color DFS to detect circular imports, and runs BFS from entry points (Next.js routes, `main`/`index` files, tests, and config files like `vitest.config.ts`) to flag orphan files.
- **Complexity Analyzer (`src/lib/dsa/astComplexity.ts`)** — Walks the TypeScript/JavaScript AST for exact cyclomatic complexity and nesting depth, with indentation and brace heuristics for Python and Java.
- **Top Offenders Ranking (`src/lib/dsa/maxHeap.ts`)** — Ranks high-risk files by cyclomatic complexity, nesting depth, line count, and coupling using a max-heap.
- **Duplicate Code Detector (`src/lib/dsa/duplicateHasher.ts`)** — Uses Rabin-Karp rolling hashing with exact-line verification to detect cloned code blocks in expected linear time.
- **Commit-Versioned Cache (`src/lib/dsa/lruCache.ts`)** — Caches audit reports keyed by repository and latest commit SHA using an LRU cache.
- **Security & Exposure Gate (`src/lib/dsa/securityScanner.ts`)** — Runs five static checks: sensitive committed files (`.env`, private keys, credential docs, raw DB dumps), provider API key signatures and Shannon entropy detection, client-bundle public env leaks, injection/XSS/RCE sinks, and transport/auth/CORS misconfigurations. Evidence is masked (`****`), and critical findings hard-cap the final score at 39 or below.

## AI Recruiter Verdict

When enabled, RepoJudge sends the computed metrics and redacted security findings to a cloud AI reviewer (`src/lib/ai.ts`) powered by **Groq (`openai/gpt-oss-120b`)** as primary with **Google Gemini (`gemini-3.8-flash`)** fallback, protected by per-IP rate limiting.

## Tech Stack

- **Frontend & API:** Next.js 16, React 19, TypeScript, Tailwind CSS v4
- **Graph & UI:** `@xyflow/react` and `lucide-react`
- **Testing & CI:** Vitest unit test suite (`tests/`) with GitHub Actions (`.github/workflows/ci.yml`) running `next typegen`, `tsc --noEmit`, and `npm test` on every push

## Local Development

```bash
npm install --legacy-peer-deps
```

Copy `.env.example` to `.env.local` and add your `GROQ_API_KEY` and `GEMINI_API_KEY` (plus an optional read-only `GITHUB_TOKEN` for higher GitHub API rate limits), then start the dev server:

```bash
npm run dev
```

## Verification

```bash
npx next typegen
npx tsc --noEmit
npm test
npm run build
```

## Self-Audit Benchmark

Auditing `unnatied-web/repo-judge` itself scores **89/100 (Market-Ready)** with 0 circular imports, 0 orphan files, 4/4 repository hygiene checks passing, and 5/5 security checks passing.
