import { NextResponse } from 'next/server';
import type {
  AuditReport,
  AuditRequestBody,
  WorstFileSnippet,
} from '@/lib/types';
import {
  GitHubError,
  fetchRepoContents,
  fetchRepoHead,
  parseGitHubUrl,
} from '@/lib/github';
import { getSharedAuditCache } from '@/lib/dsa/lruCache';
import { analyzeDependencyGraph } from '@/lib/dsa/directedGraph';
import { analyzeFilesComplexity } from '@/lib/dsa/astComplexity';
import { getTopWorstFiles } from '@/lib/dsa/maxHeap';
import { detectDuplicateCode } from '@/lib/dsa/duplicateHasher';
import { analyzeRepoSecurity } from '@/lib/dsa/securityScanner';
import { scanDependenciesWithOSV } from '@/lib/osvScanner';
import { analyzeCommitHistory } from '@/lib/commitAnalyzer';
import { analyzeRepoHygiene } from '@/lib/hygiene';
import { calculateAuditScore } from '@/lib/scorer';
import { generateAIVerdict } from '@/lib/ai';

const MAX_ANALYZED_FILES = 35;
const WORST_FILES_LIMIT = 3;
const MAX_SNIPPET_LINES = 120;

// Lightweight per-IP sliding-window rate limiter to protect GitHub & AI free quotas
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = process.env.NODE_ENV === 'production' ? 15 : 100;
const ipRequestLog = new Map<string, number[]>();

function getClientIp(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded) {
    return forwarded.split(',')[0].trim();
  }
  return request.headers.get('x-real-ip')?.trim() || 'local';
}

function checkRateLimit(ip: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const windowStart = now - RATE_LIMIT_WINDOW_MS;

  if (ipRequestLog.size > 500) {
    for (const [key, timestamps] of ipRequestLog.entries()) {
      if (timestamps.every((t) => t <= windowStart)) {
        ipRequestLog.delete(key);
      }
    }
  }

  const recent = (ipRequestLog.get(ip) ?? []).filter((t) => t > windowStart);
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    const oldestInWindow = recent[0];
    const retryAfterSec = Math.max(
      1,
      Math.ceil((oldestInWindow + RATE_LIMIT_WINDOW_MS - now) / 1000)
    );
    ipRequestLog.set(ip, recent);
    return { allowed: false, retryAfterSec };
  }

  recent.push(now);
  ipRequestLog.set(ip, recent);
  return { allowed: true, retryAfterSec: 0 };
}

export async function POST(request: Request) {
  const startedAt = Date.now();

  const clientIp = getClientIp(request);
  const limit = checkRateLimit(clientIp);
  if (!limit.allowed) {
    return NextResponse.json(
      {
        error: `Too many audit requests. Please wait ${limit.retryAfterSec}s before trying again.`,
      },
      {
        status: 429,
        headers: { 'Retry-After': String(limit.retryAfterSec) },
      }
    );
  }

  let body: AuditRequestBody;
  try {
    const raw = (await request.json()) as unknown;
    if (!raw || typeof raw !== 'object') {
      return NextResponse.json(
        { error: 'Request body must be a JSON object.' },
        { status: 400 }
      );
    }
    body = raw as AuditRequestBody;
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON request body.' },
      { status: 400 }
    );
  }

  if (typeof body.repoUrl !== 'string' || !body.repoUrl.trim()) {
    return NextResponse.json(
      { error: 'Please provide a public GitHub repository URL.' },
      { status: 400 }
    );
  }

  const includeAI = body.includeAI !== false;

  try {
    // 1) Parse URL & fetch latest commit SHA + commit history (2 GitHub API calls)
    const { owner, repo } = parseGitHubUrl(body.repoUrl);
    const head = await fetchRepoHead(owner, repo);
    const repoLabel = `${head.owner}/${head.repo}`;

    // 2) Cache-Aside check: versioned key auto-invalidates on new commits
    const cache = getSharedAuditCache<AuditReport>(50);
    const cacheKey = `${repoLabel.toLowerCase()}@${head.latestCommitSha}:${includeAI ? 'ai' : 'static'}`;
    const cachedReport = cache.get(cacheKey);

    if (cachedReport) {
      return NextResponse.json({
        ...cachedReport,
        cacheStatus: 'HIT',
        durationMs: Date.now() - startedAt,
      } satisfies AuditReport);
    }

    // 3) Download repo file tree + up to 35 prioritized source files + manifests
    const contents = await fetchRepoContents(head, MAX_ANALYZED_FILES);
    if (contents.files.length === 0) {
      return NextResponse.json(
        {
          error:
            'No supported source files (.ts, .tsx, .js, .jsx, .py, .java) were found in this repository.',
        },
        { status: 422 }
      );
    }

    // 4) Run static DSA + DevSecOps + OSV.dev CVE + Commit Intelligence engines
    const graph = analyzeDependencyGraph(contents.files);
    const complexities = analyzeFilesComplexity(contents.files, graph);
    const worstFiles = getTopWorstFiles(complexities, WORST_FILES_LIMIT);
    const duplicates = detectDuplicateCode(contents.files, 5);
    const commitDiscipline = analyzeCommitHistory(head.commits);
    const hygiene = analyzeRepoHygiene({
      allRepoPaths: contents.allRepoPaths,
      files: contents.files,
      readmeContent: contents.readmeContent,
      totalCommits: head.totalCommits,
    });
    const cveFindings = await scanDependenciesWithOSV(contents.manifests);
    const security = analyzeRepoSecurity({
      allRepoPaths: contents.allRepoPaths,
      files: contents.files,
      extraFindings: cveFindings,
    });

    // Keep hygiene secret badge in sync with deep security scanner
    const exposedPaths = new Set(hygiene.leakedSecretPaths);
    for (const f of security.findings) {
      if (
        f.severity === 'critical' &&
        (f.category === 'sensitive_files' ||
          f.category === 'leaked_secrets' ||
          f.category === 'client_exposure')
      ) {
        exposedPaths.add(f.file);
      }
    }
    hygiene.leakedSecretPaths = Array.from(exposedPaths);
    hygiene.hasLeakedSecrets = hygiene.leakedSecretPaths.length > 0;

    // 5) Compute deterministic 0-100 score & adaptive solo/team tier
    const { score, tier, calibrationProfile } = calculateAuditScore({
      graph,
      complexities,
      duplicates,
      hygiene,
      security,
      commitDiscipline,
    });

    // 6) Optional cloud AI verdict (Groq primary -> Gemini fallback)
    let aiVerdict = null;
    if (includeAI) {
      const fileContentMap = new Map<string, string>();
      for (const file of contents.files) {
        fileContentMap.set(file.path, file.content);
      }

      const worstFileSnippets: WorstFileSnippet[] = worstFiles.map((wf) => {
        const rawContent = fileContentMap.get(wf.path) ?? '';
        const codeSnippet = rawContent
          .split(/\r?\n/)
          .slice(0, MAX_SNIPPET_LINES)
          .join('\n');

        return {
          path: wf.path,
          cyclomaticComplexity: wf.cyclomaticComplexity,
          maxNestingDepth: wf.maxNestingDepth,
          lineCount: wf.lineCount,
          offenderScore: wf.offenderScore,
          codeSnippet,
        };
      });

      aiVerdict = await generateAIVerdict({
        repo: repoLabel,
        score,
        tier,
        calibrationProfile,
        commitDiscipline,
        cycles: graph.cycles,
        orphanCount: graph.orphans.length,
        duplicationPercent: duplicates.duplicationPercent,
        hygiene,
        security: {
          status: security.status,
          criticalCount: security.criticalCount,
          highCount: security.highCount,
          mediumCount: security.mediumCount,
          topFindings: security.findings.slice(0, 6).map((f) => ({
            severity: f.severity,
            title: f.title,
            file: f.file,
            line: f.line,
          })),
        },
        worstFiles: worstFileSnippets,
      });
    }

    const report: AuditReport = {
      repo: repoLabel,
      commitSha: head.latestCommitSha,
      analyzedFilesCount: contents.files.length,
      totalSourceFiles: contents.totalSourceFiles,
      cacheStatus: 'MISS',
      score,
      tier,
      calibrationProfile,
      commitDiscipline,
      graph,
      complexities,
      worstFiles,
      duplicates,
      hygiene,
      security,
      aiVerdict,
      durationMs: Date.now() - startedAt,
    };

    // 7) Always cache static runs; only cache AI runs if an AI provider replied
    if (!includeAI || aiVerdict !== null) {
      cache.set(cacheKey, report);
    }

    return NextResponse.json(report);
  } catch (err: unknown) {
    if (err instanceof GitHubError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error('[api/audit] Unexpected error:', err);
    return NextResponse.json(
      { error: 'Audit failed unexpectedly. Check the server terminal.' },
      { status: 500 }
    );
  }
}
