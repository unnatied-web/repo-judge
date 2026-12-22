import type {
  AuditTier,
  DependencyGraphResult,
  DuplicateReport,
  FileComplexity,
  HygieneFlags,
} from './types';

export interface ScoreInput {
  graph: DependencyGraphResult;
  complexities: FileComplexity[];
  duplicates: DuplicateReport;
  hygiene: HygieneFlags;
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
 * Deterministic 0-100 engineering rubric.
 * Starts at 100 and applies capped penalties for DSA + hygiene red flags.
 */
export function calculateAuditScore(input: ScoreInput): ScoreResult {
  const { graph, complexities, duplicates, hygiene } = input;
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

  // 5) Repo hygiene red flags
  if (hygiene.hasLeakedSecrets) {
    score -= 25;
  }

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

  const finalScore = Math.max(0, Math.min(100, Math.round(score)));
  return {
    score: finalScore,
    tier: getTierForScore(finalScore),
  };
}
