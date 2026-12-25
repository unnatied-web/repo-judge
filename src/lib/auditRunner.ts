import type { AuditReport, WorstFileSnippet } from './types';
import {
  GitHubError,
  fetchRepoContents,
  fetchRepoHead,
  parseGitHubUrl,
} from './github';
import { getSharedAuditCache } from './dsa/lruCache';
import { analyzeDependencyGraph } from './dsa/directedGraph';
import { analyzeFilesComplexityAsync } from './dsa/astComplexity';
import { analyzeUnusedExports } from './dsa/unusedExports';
import { getTopWorstFiles } from './dsa/maxHeap';
import { detectDuplicateCode } from './dsa/duplicateHasher';
import { analyzeRepoSecurity } from './dsa/securityScanner';
import { scanDependenciesWithOSV } from './osvScanner';
import { scanGitHubWorkflows } from './cicdScanner';
import { analyzeCommitHistory } from './commitAnalyzer';
import { analyzeRepoHygiene } from './hygiene';
import { calculateAuditScore } from './scorer';
import { generateAIVerdict } from './ai';

const MAX_ANALYZED_FILES = 200;
const WORST_FILES_LIMIT = 3;
const MAX_SNIPPET_LINES = 120;

export class AuditPipelineError extends Error {
  status: number;

  constructor(message: string, status = 500) {
    super(message);
    this.name = 'AuditPipelineError';
    this.status = status;
  }
}

export async function runRepoAudit(options: {
  repoUrl: string;
  includeAI: boolean;
}): Promise<AuditReport> {
  const startedAt = Date.now();
  const { repoUrl, includeAI } = options;

  try {
    const { owner, repo } = parseGitHubUrl(repoUrl);
    const head = await fetchRepoHead(owner, repo);
    const repoLabel = `${head.owner}/${head.repo}`;

    const cache = getSharedAuditCache<AuditReport>(50);
    const cacheKey = `${repoLabel.toLowerCase()}@${head.latestCommitSha}:${includeAI ? 'ai' : 'static'}`;
    const cachedReport = cache.get(cacheKey);

    if (cachedReport) {
      return {
        ...cachedReport,
        cacheStatus: 'HIT',
        durationMs: Date.now() - startedAt,
      };
    }

    const contents = await fetchRepoContents(head, MAX_ANALYZED_FILES);
    if (contents.files.length === 0) {
      throw new AuditPipelineError(
        'No supported source files (.ts, .tsx, .js, .jsx, .py, .java) were found in this repository.',
        422
      );
    }

    const graph = analyzeDependencyGraph(contents.files);
    const complexities = await analyzeFilesComplexityAsync(contents.files, graph);
    const unusedExports = analyzeUnusedExports(contents.files);
    const worstFiles = getTopWorstFiles(complexities, WORST_FILES_LIMIT);
    const duplicates = detectDuplicateCode(contents.files, 5);
    const commitDiscipline = analyzeCommitHistory(head.commits);
    const hygiene = analyzeRepoHygiene({
      allRepoPaths: contents.allRepoPaths,
      files: contents.files,
      readmeContent: contents.readmeContent,
      totalCommits: head.totalCommits,
    });

    const [cveFindings, cicdFindings] = await Promise.all([
      scanDependenciesWithOSV(contents.manifests),
      Promise.resolve(scanGitHubWorkflows(contents.workflows)),
    ]);

    const security = analyzeRepoSecurity({
      allRepoPaths: contents.allRepoPaths,
      files: contents.files,
      extraFindings: [...cveFindings, ...cicdFindings],
    });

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

    const { score, tier, calibrationProfile } = calculateAuditScore({
      graph,
      complexities,
      duplicates,
      hygiene,
      security,
      commitDiscipline,
      unusedExports,
    });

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
          cognitiveComplexity: wf.cognitiveComplexity,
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
      ingestionMode: contents.ingestionMode,
      cacheStatus: 'MISS',
      score,
      tier,
      calibrationProfile,
      commitDiscipline,
      unusedExports,
      graph,
      complexities,
      worstFiles,
      duplicates,
      hygiene,
      security,
      aiVerdict,
      durationMs: Date.now() - startedAt,
    };

    if (!includeAI || aiVerdict !== null) {
      cache.set(cacheKey, report);
    }

    return report;
  } catch (err: unknown) {
    if (err instanceof AuditPipelineError) throw err;
    if (err instanceof GitHubError) {
      throw new AuditPipelineError(err.message, err.status);
    }
    throw err;
  }
}
