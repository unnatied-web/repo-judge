import type { AuditReport, SecuritySeverity } from './types';

export interface SarifRule {
  id: string;
  name: string;
  shortDescription: { text: string };
  fullDescription: { text: string };
  defaultConfiguration: { level: 'error' | 'warning' | 'note' };
  properties?: {
    tags?: string[];
    'security-severity'?: string;
  };
}

export interface SarifResult {
  ruleId: string;
  level: 'error' | 'warning' | 'note';
  message: { text: string };
  locations: Array<{
    physicalLocation: {
      artifactLocation: { uri: string };
      region?: { startLine: number };
    };
  }>;
}

export interface SarifLog {
  $schema: string;
  version: '2.1.0';
  runs: Array<{
    tool: {
      driver: {
        name: string;
        version: string;
        informationUri: string;
        rules: SarifRule[];
      };
    };
    properties: {
      repo: string;
      commitSha: string;
      score: number;
      tier: string;
      criticalCount: number;
      highCount: number;
      mediumCount: number;
    };
    results: SarifResult[];
  }>;
}

function mapSeverityToSarifLevel(
  severity: SecuritySeverity
): 'error' | 'warning' {
  return severity === 'medium' ? 'warning' : 'error';
}

function mapSeverityToNumericScore(severity: SecuritySeverity): string {
  switch (severity) {
    case 'critical':
      return '9.5';
    case 'high':
      return '7.8';
    case 'medium':
      return '5.0';
  }
}

function normalizeArtifactUri(filePath: string): string {
  if (!filePath || filePath === '(repo root)') return 'README.md';
  return filePath.replace(/^\/+/, '');
}

/**
 * Converts a RepoJudge AuditReport into an OASIS SARIF 2.1.0 document
 * compatible with GitHub Code Scanning (`github/codeql-action/upload-sarif`).
 */
export function buildSarifReport(
  report: AuditReport,
  siteOrigin = 'https://repo-judge.vercel.app'
): SarifLog {
  const rulesMap = new Map<string, SarifRule>();
  const results: SarifResult[] = [];

  const ensureRule = (rule: SarifRule) => {
    if (!rulesMap.has(rule.id)) {
      rulesMap.set(rule.id, rule);
    }
  };

  // 1) Security, CVE & CI/CD Supply-Chain Findings
  for (const finding of report.security.findings) {
    const ruleId = `repojudge/${finding.category}/${finding.id.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
    const level = mapSeverityToSarifLevel(finding.severity);

    ensureRule({
      id: ruleId,
      name: finding.title,
      shortDescription: { text: finding.title },
      fullDescription: { text: finding.fix },
      defaultConfiguration: { level },
      properties: {
        tags: ['security', finding.category],
        'security-severity': mapSeverityToNumericScore(finding.severity),
      },
    });

    results.push({
      ruleId,
      level,
      message: {
        text: `${finding.title} — ${finding.evidence}. Fix: ${finding.fix}`,
      },
      locations: [
        {
          physicalLocation: {
            artifactLocation: { uri: normalizeArtifactUri(finding.file) },
            ...(finding.line && finding.line > 0
              ? { region: { startLine: finding.line } }
              : {}),
          },
        },
      ],
    });
  }

  // 2) Circular Dependency Cycles
  if (report.graph.cycles.length > 0) {
    const cycleRuleId = 'repojudge/architecture/circular-dependency';
    ensureRule({
      id: cycleRuleId,
      name: 'Circular Import Dependency',
      shortDescription: { text: 'Circular import cycle detected by 3-color DFS' },
      fullDescription: {
        text: 'Break circular imports by extracting shared types/helpers into a leaf module.',
      },
      defaultConfiguration: { level: 'warning' },
      properties: { tags: ['architecture', 'maintainability'] },
    });

    for (const cycle of report.graph.cycles.slice(0, 10)) {
      const chain = [...cycle, cycle[0]].join(' -> ');
      results.push({
        ruleId: cycleRuleId,
        level: 'warning',
        message: { text: `Circular import chain: ${chain}` },
        locations: [
          {
            physicalLocation: {
              artifactLocation: { uri: normalizeArtifactUri(cycle[0]) },
              region: { startLine: 1 },
            },
          },
        ],
      });
    }
  }

  // 3) Symbol-Level Unused Exports
  if (report.unusedExports && report.unusedExports.unusedExports.length > 0) {
    const unusedRuleId = 'repojudge/dead-code/unused-export';
    ensureRule({
      id: unusedRuleId,
      name: 'Unused Exported Symbol',
      shortDescription: {
        text: 'Exported symbol is never imported anywhere in the repository',
      },
      fullDescription: {
        text: 'Remove unused exports or make them module-private to reduce dead code.',
      },
      defaultConfiguration: { level: 'note' },
      properties: { tags: ['dead-code', 'maintainability'] },
    });

    for (const item of report.unusedExports.unusedExports.slice(0, 20)) {
      results.push({
        ruleId: unusedRuleId,
        level: 'note',
        message: {
          text: `Unused exported ${item.kind} \`${item.symbol}\` in ${item.file}:${item.line}`,
        },
        locations: [
          {
            physicalLocation: {
              artifactLocation: { uri: normalizeArtifactUri(item.file) },
              region: { startLine: Math.max(1, item.line) },
            },
          },
        ],
      });
    }
  }

  return {
    $schema:
      'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'RepoJudge',
            version: '3.0.0',
            informationUri: siteOrigin.replace(/\/+$/, ''),
            rules: Array.from(rulesMap.values()),
          },
        },
        properties: {
          repo: report.repo,
          commitSha: report.commitSha,
          score: report.score,
          tier: report.tier,
          criticalCount: report.security.criticalCount,
          highCount: report.security.highCount,
          mediumCount: report.security.mediumCount,
        },
        results,
      },
    ],
  };
}

/**
 * Generates a hardened, least-privilege GitHub Actions workflow YAML
 * that uploads RepoJudge SARIF results to GitHub Code Scanning and gates PRs by score.
 */
export function buildGitHubActionGateYaml(
  siteOrigin = 'https://repo-judge.vercel.app',
  minScore = 65
): string {
  const cleanOrigin = siteOrigin.replace(/\/+$/, '');
  return [
    'name: RepoJudge Quality & Security Gate',
    '',
    'on:',
    '  push:',
    '    branches: [main]',
    '  pull_request:',
    '',
    'permissions:',
    '  contents: read',
    '  security-events: write',
    '',
    'jobs:',
    '  repojudge-gate:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - name: Run RepoJudge Static + CVE + AST Audit (SARIF)',
    '        env:',
    `          REPOJUDGE_ORIGIN: ${cleanOrigin}`,
    `          MIN_SCORE: "${minScore}"`,
    '        run: |',
    '          curl -sS -D headers.txt "${REPOJUDGE_ORIGIN}/api/sarif/${{ github.repository }}" -o repojudge.sarif',
    '          SCORE=$(grep -i "^x-repojudge-score:" headers.txt | awk \'{print $2}\' | tr -d "\\r")',
    '          CRIT=$(grep -i "^x-repojudge-critical:" headers.txt | awk \'{print $2}\' | tr -d "\\r")',
    '          echo "RepoJudge Score: ${SCORE}/100 (Critical findings: ${CRIT})"',
    '          if [ "${CRIT:-0}" -gt 0 ]; then',
    '            echo "::error::RepoJudge blocked PR due to ${CRIT} critical security finding(s)."',
    '            exit 1',
    '          fi',
    '          if [ "${SCORE:-0}" -lt "${MIN_SCORE}" ]; then',
    '            echo "::error::RepoJudge score ${SCORE} is below required minimum ${MIN_SCORE}."',
    '            exit 1',
    '          fi',
    '',
    '      - name: Upload SARIF to GitHub Code Scanning',
    '        if: always()',
    '        uses: github/codeql-action/upload-sarif@v3',
    '        with:',
    '          sarif_file: repojudge.sarif',
    '',
  ].join('\n');
}
