import type {
  AuditTier,
  CalibrationProfile,
  CommitDisciplineReport,
  DependencyGraphResult,
  DuplicateReport,
  FileComplexity,
  HygieneFlags,
  SecurityReport,
  UnusedExportReport,
} from './types';

interface ScoreInput {
  graph: DependencyGraphResult;
  complexities: FileComplexity[];
  duplicates: DuplicateReport;
  hygiene: HygieneFlags;
  security?: SecurityReport;
  commitDiscipline?: CommitDisciplineReport;
  unusedExports?: UnusedExportReport;
}

interface ScoreResult {
  score: number;
  tier: AuditTier;
  calibrationProfile: CalibrationProfile;
}

export function getTierForScore(score: number): AuditTier {
  if (score >= 85) return 'Market-Ready';
  if (score >= 65) return 'Resume-Ready';
  if (score >= 40) return 'Lacking';
  return 'Total Trash';
}

function computeComplexityPenalty(complexities: FileComplexity[]): number {
  if (complexities.length === 0) return 0;

  let penalty = 0;

  // Whole-file summed cyclomatic complexity (20+ avg signals bloated modules)
  const avgComplexity =
    complexities.reduce((sum, f) => sum + f.cyclomaticComplexity, 0) /
    complexities.length;
  if (avgComplexity > 20) {
    penalty += Math.min(12, Math.round((avgComplexity - 20) * 0.7));
  }

  // Whole-file summed cognitive complexity (65+ signals a god-file)
  const worstCognitive = complexities.reduce(
    (max, f) => Math.max(max, f.cognitiveComplexity ?? 0),
    0
  );
  if (worstCognitive > 65) {
    penalty += Math.min(8, Math.round((worstCognitive - 65) * 0.15));
  }

  // Deep nesting stays strict (depth >= 4 is always a real readability smell)
  const worstNesting = complexities.reduce(
    (max, f) => Math.max(max, f.maxNestingDepth),
    0
  );
  if (worstNesting >= 4) {
    penalty += Math.min(10, (worstNesting - 3) * 3);
  }

  return penalty;
}

function computeHygienePenalty(
  hygiene: HygieneFlags,
  commitDiscipline: CommitDisciplineReport | undefined,
  calibrationProfile: CalibrationProfile,
  isSmallSoloRepo: boolean
): number {
  let penalty = 0;

  const readmeMinWords = isSmallSoloRepo ? 120 : 200;
  if (!hygiene.hasReadme) {
    penalty += 10;
  } else if (hygiene.readmeWordCount < readmeMinWords) {
    penalty += calibrationProfile === 'team' ? 6 : 4;
  }

  if (!hygiene.hasTests) {
    penalty += calibrationProfile === 'team' ? 10 : isSmallSoloRepo ? 6 : 8;
  }

  if (commitDiscipline) {
    if (commitDiscipline.isSingleCommitDump) penalty += 10;
    else if (commitDiscipline.isBurstUpload) penalty += 7;

    if (
      !commitDiscipline.isSingleCommitDump &&
      commitDiscipline.sampledCommits >= 4 &&
      commitDiscipline.meaningfulMessagePercent < 50
    ) {
      penalty += calibrationProfile === 'team' ? 6 : 4;
    }
  } else if (hygiene.isSingleCommitDump) {
    penalty += 8;
  }

  return penalty;
}

/**
 * Deterministic 0-100 engineering & security rubric with adaptive
 * solo vs. team calibration, cognitive complexity, unused exports,
 * commit discipline, and hard security gates.
 */
export function calculateAuditScore(input: ScoreInput): ScoreResult {
  const {
    graph,
    complexities,
    duplicates,
    hygiene,
    security,
    commitDiscipline,
    unusedExports,
  } = input;

  const calibrationProfile: CalibrationProfile =
    commitDiscipline && !commitDiscipline.isSoloProject ? 'team' : 'solo';
  const isSmallSoloRepo =
    calibrationProfile === 'solo' && graph.nodes.length <= 12;

  let score = 100;

  // 1) Circular dependencies (-8 each, capped at -24)
  score -= Math.min(24, graph.cycles.length * 8);

  // 2) Orphan / dead files ratio
  const totalNodes = graph.nodes.length;
  if (totalNodes > 0 && graph.orphans.length > 0) {
    const orphanRatio = graph.orphans.length / totalNodes;
    const cap = isSmallSoloRepo ? 7 : 10;
    const mult = isSmallSoloRepo ? 14 : 20;
    score -= Math.min(cap, Math.round(orphanRatio * mult));
  }

  // 2b) Symbol-level unused exports dead code (capped at -6)
  if (
    unusedExports &&
    unusedExports.totalExports >= 5 &&
    unusedExports.unusedCount > 0
  ) {
    const unusedRatio = unusedExports.unusedCount / unusedExports.totalExports;
    if (unusedRatio >= 0.25) {
      score -= Math.min(6, Math.round((unusedRatio - 0.15) * 12));
    }
  }

  // 3) Cyclomatic complexity, cognitive complexity & deep nesting
  score -= computeComplexityPenalty(complexities);

  // 4) Duplicate copy-pasted code (capped at -15)
  score -= Math.min(15, Math.round(duplicates.duplicationPercent * 0.5));

  // 5) Security & Supply-Chain Gate (SAST + OSV.dev CVEs + CI/CD)
  if (security) {
    score -= Math.min(35, security.criticalCount * 20);
    score -= Math.min(18, security.highCount * 8);
    score -= Math.min(8, security.mediumCount * 3);
  } else if (hygiene.hasLeakedSecrets) {
    score -= 25;
  }

  // 6) Adaptive Repo Hygiene & Commit Discipline
  score -= computeHygienePenalty(
    hygiene,
    commitDiscipline,
    calibrationProfile,
    isSmallSoloRepo
  );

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
    calibrationProfile,
  };
}
