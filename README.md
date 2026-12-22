# RepoJudge

RepoJudge is a free, open-source static code and architecture auditor for public GitHub repositories, paired with a local AI recruiter verdict powered by Ollama. Paste any public repository URL to inspect circular imports, unreachable orphan files, cyclomatic complexity, copy-pasted code blocks, and repository hygiene before sharing a project on your resume.

## Why RepoJudge

Most student repositories look fine from the file tree while hiding structural debt underneath: deeply nested conditionals, dead files, duplicated code blocks, committed `.env` secrets, or single-commit dumps. RepoJudge separates deterministic static analysis from LLM commentary—every score is computed locally using explicit data structures and algorithms, while Ollama is used strictly to turn verified metrics and code snippets into blunt, actionable engineering feedback.

## Core Analysis Pipeline

Every audit fetches up to 35 prioritized source files (`.ts`, `.tsx`, `.js`, `.jsx`, `.py`, `.java`) from a public repository and runs five custom DSA modules plus deterministic hygiene checks:

| Module | Data Structure / Algorithm | Purpose | Time Complexity |
| :--- | :--- | :--- | :--- |
| `directedGraph.ts` | Adjacency List, 3-Color DFS, Multi-Source BFS | Detects circular imports without diamond false positives and flags unreachable orphan files | $O(V + E)$ |
| `astComplexity.ts` | TypeScript Compiler AST DFS & Monotonic Block Stack | Measures cyclomatic complexity and maximum nesting depth across JS/TS, Python, and Java | $O(N)$ |
| `maxHeap.ts` | Binary Max-Heap | Extracts the top 3 highest-risk offender files by complexity, nesting, size, and coupling | $O(F + K \log F)$ |
| `duplicateHasher.ts` | Rabin-Karp Rolling Hash (5-line sliding window) | Finds normalized copy-pasted blocks across and within files | $O(N)$ |
| `lruCache.ts` | Hash Map + Doubly Linked List | Caches completed audits in memory using commit-versioned keys (`owner/repo@sha:mode`) | $O(1)$ |

## Hygiene Checks & Scoring Rubric

Every repository starts at **100** and loses capped points for architectural and hygiene red flags:

- **Leaked Secrets:** Flags committed `.env` files (excluding `.example` / `.template`) and regex matches for common API keys and private key blocks.
- **README Quality:** Verifies a root README exists and contains at least 200 words of non-code documentation.
- **Automated Tests:** Scans the repository tree for standard unit or integration test files.
- **Commit History:** Flags single-commit repository dumps.

Final scores map to four tiers:
- **85 – 100 (`Market-Ready`):** Clean dependency graph, controlled complexity, tests, and solid documentation.
- **65 – 84 (`Resume-Ready`):** Solid engineering structure with minor hygiene or complexity debt.
- **40 – 64 (`Lacking`):** Noticeable structural debt, high complexity, clones, or missing fundamentals.
- **0 – 39 (`Total Trash`):** Severe architectural issues, leaked secrets, or unmaintained dumps.

## Tech Stack

- **Framework:** Next.js (App Router), React, TypeScript
- **Styling & Visualization:** Tailwind CSS, Lucide React, React Flow (`@xyflow/react`)
- **Static Parsing:** TypeScript Compiler API (`typescript`)
- **Local AI:** Ollama (`/api/chat`, offline-safe fallback when Ollama is stopped)

## Running Locally

### 1. Install Dependencies

```bash
git clone [https://github.com/unnatied-web/repo-judge.git](https://github.com/unnatied-web/repo-judge.git)
cd repo-judge
npm install
```

### 2. Configure Environment Variables (Optional)

Create a `.env.local` file in the project root if you want a higher GitHub API rate limit or a custom Ollama model:

```env
# Optional: raises GitHub API limit from 60/hr to 5,000/hr
GITHUB_TOKEN=

# Optional local Ollama overrides
OLLAMA_URL=http://localhost:11434
OLLAMA_MODEL=granite4:3b
```

### 3. Pull a Local Model (Optional for AI Verdict)

RepoJudge works completely offline without Ollama by returning the static DSA report on its own. To enable the AI recruiter verdict:

```bash
ollama pull granite4:3b
ollama serve
```

### 4. Start the Development Server

```bash
npm run dev
```

Open `http://localhost:3000`, paste any public GitHub URL (or press `/` to focus the search bar), and click **Audit repository**.

## API Reference

`POST /api/audit` accepts a JSON body and returns the full `AuditReport` payload:

```json
{
  "repoUrl": "[https://github.com/unnatied-web/repo-judge](https://github.com/unnatied-web/repo-judge)",
  "includeAI": true
}
```
