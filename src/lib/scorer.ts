import type {
  AuditTier,
  DependencyGraphResult,
  DuplicateReport,
  FileComplexity,
  HygieneFlags,
  SecurityReport,
} from './types';

export interface ScoreInput {
  graph: DependencyGraphResult;
  complexities: FileComplexity[];
  duplicates: DuplicateReport;
  hygiene: HygieneFlags;
  security?: SecurityReport;
}

export interface ScoreResult {
  score: number;
  tier: AuditTier;
}

export function getTierForScore(score: number): AuditTier {
  if (score >= 85) return 'Market-Ready';
  if (score >= 65) return 'Resume-Ready';
  if (score >= 40) return 'Lacking';
  return 'Total Trash';
}

/**
 * Deterministic 0-100 engineering & security rubric.
 * Starts at 100, applies capped penalties, and enforces hard score caps
 * when critical secrets or exploitable vulnerabilities are exposed.
 */
export function calculateAuditScore(input: ScoreInput): ScoreResult {
  const { graph, complexities, duplicates, hygiene, security } = input;
  let score = 100;

  // 1) Circular dependencies (-8 each, capped at -24)
  score -= Math.min(24, graph.cycles.length * 8);

  // 2) Orphan / dead files ratio (capped at -10)
  const totalNodes = graph.nodes.length;
  if (totalNodes > 0 && graph.orphans.length > 0) {
    const orphanRatio = graph.orphans.length / totalNodes;
    score -= Math.min(10, Math.round(orphanRatio * 20));
  }

  // 3) Cyclomatic complexity & deep nesting (capped at -12 and -10)
  if (complexities.length > 0) {
    const avgComplexity =
      complexities.reduce((sum, f) => sum + f.cyclomaticComplexity, 0) /
      complexities.length;

    if (avgComplexity > 10) {
      score -= Math.min(12, Math.round((avgComplexity - 10) * 1.2));
    }

    const worstNesting = complexities.reduce(
      (max, f) => Math.max(max, f.maxNestingDepth),
      0
    );
    if (worstNesting >= 4) {
      score -= Math.min(10, (worstNesting - 3) * 3);
    }
  }

  // 4) Duplicate copy-pasted code (capped at -15)
  score -= Math.min(15, Math.round(duplicates.duplicationPercent * 0.5));

  // 5) Security & Exposure Gate (replaces duplicate secret penalty when present)
  if (security) {
    score -= Math.min(35, security.criticalCount * 20);
    score -= Math.min(18, security.highCount * 8);
    score -= Math.min(8, security.mediumCount * 3);
  } else if (hygiene.hasLeakedSecrets) {
    score -= 25;
  }

  // 6) Repo hygiene red flags
  if (!hygiene.hasReadme) {
    score -= 10;
  } else if (hygiene.readmeWordCount < 200) {
    score -= 5;
  }

  if (!hygiene.hasTests) {
    score -= 8;
  }

  if (hygiene.isSingleCommitDump) {
    score -= 8;
  }

  // 7) Hard security gate: critical secret/file leaks can never pass as Resume-Ready
  const hasSecretOrFileExposure = security
    ? security.findings.some(
        (f) =>
          f.severity === 'critical' &&
          (f.category === 'sensitive_files' ||
            f.category === 'leaked_secrets' ||
            f.category === 'client_exposure')
      )
    : hygiene.hasLeakedSecrets;

  if (hasSecretOrFileExposure) {
    score = Math.min(score, 39);
  } else if (security && security.criticalCount > 0) {
    score = Math.min(score, 59);
  }

  const finalScore = Math.max(0, Math.min(100, Math.round(score)));
  return {
    score: finalScore,
    tier: getTierForScore(finalScore),
  };
}
