import type {
  AuditTier,
  CalibrationProfile,
  CommitDisciplineReport,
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
  commitDiscipline?: CommitDisciplineReport;
}

export interface ScoreResult {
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

/**
 * Deterministic 0-100 engineering & security rubric with adaptive
 * solo vs. team calibration, commit-discipline scoring, and hard security gates.
 */
export function calculateAuditScore(input: ScoreInput): ScoreResult {
  const { graph, complexities, duplicates, hygiene, security, commitDiscipline } =
    input;

  const calibrationProfile: CalibrationProfile =
    commitDiscipline && !commitDiscipline.isSoloProject ? 'team' : 'solo';
  const isSmallSoloRepo =
    calibrationProfile === 'solo' && graph.nodes.length <= 12;

  let score = 100;

  // 1) Circular dependencies (-8 each, capped at -24)
  score -= Math.min(24, graph.cycles.length * 8);

  // 2) Orphan / dead files ratio (gentler cap for small solo repos)
  const totalNodes = graph.nodes.length;
  if (totalNodes > 0 && graph.orphans.length > 0) {
    const orphanRatio = graph.orphans.length / totalNodes;
    const orphanCap = isSmallSoloRepo ? 7 : 10;
    const orphanMultiplier = isSmallSoloRepo ? 14 : 20;
    score -= Math.min(orphanCap, Math.round(orphanRatio * orphanMultiplier));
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

  // 5) Security & Exposure Gate (including OSV.dev CVEs)
  if (security) {
    score -= Math.min(35, security.criticalCount * 20);
    score -= Math.min(18, security.highCount * 8);
    score -= Math.min(8, security.mediumCount * 3);
  } else if (hygiene.hasLeakedSecrets) {
    score -= 25;
  }

  // 6) Adaptive Repo Hygiene & Commit Discipline
  const readmeMinWords = isSmallSoloRepo ? 120 : 200;
  if (!hygiene.hasReadme) {
    score -= 10;
  } else if (hygiene.readmeWordCount < readmeMinWords) {
    score -= calibrationProfile === 'team' ? 6 : 4;
  }

  if (!hygiene.hasTests) {
    score -= calibrationProfile === 'team' ? 10 : isSmallSoloRepo ? 6 : 8;
  }

  if (commitDiscipline) {
    if (commitDiscipline.isSingleCommitDump) {
      score -= 10;
    } else if (commitDiscipline.isBurstUpload) {
      score -= 7;
    }

    if (
      !commitDiscipline.isSingleCommitDump &&
      commitDiscipline.sampledCommits >= 4 &&
      commitDiscipline.meaningfulMessagePercent < 50
    ) {
      score -= calibrationProfile === 'team' ? 6 : 4;
    }
  } else if (hygiene.isSingleCommitDump) {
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
    calibrationProfile,
  };
}
