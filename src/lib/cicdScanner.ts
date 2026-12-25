import type { SecurityFinding } from './types';

export interface WorkflowFile {
  path: string;
  content: string;
}

// Attacker-controlled GitHub context fields that enable shell injection inside `run:` blocks
const UNTRUSTED_EXPR_REGEX =
  /\$\{\{\s*(?:github\.event\.(?:issue\.(?:title|body)|pull_request\.(?:title|body|head\.(?:ref|label))|comment\.body|review\.body|review_comment\.body|discussion\.(?:title|body)|head_commit\.message|commits\[[^\]]+\]\.message)|github\.head_ref)\s*\}\}/i;

const PULL_REQUEST_TARGET_REGEX = /\bpull_request_target\b/;
const UNTRUSTED_CHECKOUT_REF_REGEX =
  /ref:\s*[^\n]*(?:github\.event\.pull_request\.head\.(?:sha|ref)|github\.head_ref)/i;
const CHECKOUT_ACTION_REGEX = /uses:\s*actions\/checkout@/i;

const WRITE_ALL_PERMS_REGEX = /^\s*permissions\s*:\s*write-all\b/im;
const ANY_PERMS_BLOCK_REGEX = /^\s*permissions\s*:/im;

const USES_ACTION_REGEX =
  /^\s*-?\s*uses:\s*['"]?([A-Za-z0-9_.-]+)\/([A-Za-z0-9_./-]+)@([^\s'"#]+)['"]?/;

const FULL_COMMIT_SHA_REGEX = /^[0-9a-f]{40}$/i;
const FIRST_PARTY_ORGS = new Set(['actions', 'github']);

function getIndent(line: string): number {
  const expanded = line.replace(/\t/g, '  ');
  return expanded.length - expanded.trimStart().length;
}

function scanRunScriptInjection(
  lines: string[],
  filePath: string,
  findings: SecurityFinding[]
): void {
  let inRunBlock = false;
  let runBaseIndent = -1;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    const indent = getIndent(raw);

    if (inRunBlock) {
      if (trimmed.length > 0 && indent <= runBaseIndent) {
        inRunBlock = false;
      } else if (trimmed.length > 0 && !trimmed.startsWith('#')) {
        const match = raw.match(UNTRUSTED_EXPR_REGEX);
        if (match) {
          findings.push({
            id: `cicd-script-injection-${i + 1}`,
            category: 'cicd_supply_chain',
            severity: 'critical',
            title: 'GitHub Actions Shell Script Injection (${{ github.event.* }})',
            file: filePath,
            line: i + 1,
            evidence: match[0],
            fix: 'Pass attacker-controlled GitHub context values via an `env:` variable instead of interpolating `${{ ... }}` directly inside `run:`.',
          });
          return; // One critical injection alert per workflow file avoids noise
        }
      }
    }

    const runMatch = raw.match(/^(\s*(?:-\s*)?run\s*:\s*)(.*)$/);
    if (runMatch) {
      const rest = runMatch[2].trim();
      if (rest.startsWith('|') || rest.startsWith('>')) {
        inRunBlock = true;
        runBaseIndent = indent;
      } else {
        const inlineMatch = rest.match(UNTRUSTED_EXPR_REGEX);
        if (inlineMatch) {
          findings.push({
            id: `cicd-script-injection-${i + 1}`,
            category: 'cicd_supply_chain',
            severity: 'critical',
            title: 'GitHub Actions Shell Script Injection (${{ github.event.* }})',
            file: filePath,
            line: i + 1,
            evidence: inlineMatch[0],
            fix: 'Pass attacker-controlled GitHub context values via an `env:` variable instead of interpolating `${{ ... }}` directly inside `run:`.',
          });
          return;
        }
      }
    }
  }
}

function scanWorkflowFile(workflow: WorkflowFile): SecurityFinding[] {
  const findings: SecurityFinding[] = [];
  const { path: filePath, content } = workflow;
  const lines = content.split(/\r?\n/);

  // 1) Pwn Request: pull_request_target + untrusted PR head checkout
  if (
    PULL_REQUEST_TARGET_REGEX.test(content) &&
    CHECKOUT_ACTION_REGEX.test(content) &&
    UNTRUSTED_CHECKOUT_REF_REGEX.test(content)
  ) {
    const lineIdx = lines.findIndex((l) => UNTRUSTED_CHECKOUT_REF_REGEX.test(l));
    findings.push({
      id: 'cicd-pwn-request',
      category: 'cicd_supply_chain',
      severity: 'critical',
      title: 'Pwn Request RCE (pull_request_target + Untrusted PR Checkout)',
      file: filePath,
      line: lineIdx >= 0 ? lineIdx + 1 : undefined,
      evidence:
        lineIdx >= 0
          ? lines[lineIdx].trim().slice(0, 110)
          : 'pull_request_target with PR head checkout',
      fix: 'Switch trigger to `pull_request` for untrusted fork code, or never check out PR head refs inside `pull_request_target`.',
    });
  }

  // 2) Script injection via untrusted ${{ ... }} in run: blocks
  scanRunScriptInjection(lines, filePath, findings);

  // 3) Over-privileged or missing GITHUB_TOKEN permissions
  if (WRITE_ALL_PERMS_REGEX.test(content)) {
    const lineIdx = lines.findIndex((l) => WRITE_ALL_PERMS_REGEX.test(l));
    findings.push({
      id: 'cicd-write-all',
      category: 'cicd_supply_chain',
      severity: 'high',
      title: 'Over-Privileged Workflow Token (permissions: write-all)',
      file: filePath,
      line: lineIdx >= 0 ? lineIdx + 1 : undefined,
      evidence: 'permissions: write-all',
      fix: 'Replace `write-all` with least-privilege scopes such as `permissions: { contents: read }`.',
    });
  } else if (!ANY_PERMS_BLOCK_REGEX.test(content)) {
    findings.push({
      id: 'cicd-missing-permissions',
      category: 'cicd_supply_chain',
      severity: 'medium',
      title: 'Workflow Missing Explicit `permissions:` Block',
      file: filePath,
      evidence: 'Inherits repository default GITHUB_TOKEN permissions',
      fix: 'Declare an explicit top-level `permissions: contents: read` block to enforce least privilege.',
    });
  }

  // 4) Unpinned third-party GitHub Actions (tag/branch instead of immutable 40-char commit SHA)
  const unpinnedActions: Array<{ ref: string; line: number }> = [];
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(USES_ACTION_REGEX);
    if (!match) continue;
    const [, org, actionName, ref] = match;
    if (FIRST_PARTY_ORGS.has(org.toLowerCase())) continue;
    if (!FULL_COMMIT_SHA_REGEX.test(ref)) {
      unpinnedActions.push({ ref: `${org}/${actionName}@${ref}`, line: i + 1 });
    }
  }

  if (unpinnedActions.length > 0) {
    const preview = unpinnedActions
      .slice(0, 3)
      .map((a) => a.ref)
      .join(', ');
    const extra =
      unpinnedActions.length > 3 ? ` (+${unpinnedActions.length - 3} more)` : '';
    findings.push({
      id: 'cicd-unpinned-action',
      category: 'cicd_supply_chain',
      severity: 'medium',
      title: `Unpinned Third-Party GitHub Action${unpinnedActions.length > 1 ? 's' : ''} (${unpinnedActions.length})`,
      file: filePath,
      line: unpinnedActions[0].line,
      evidence: `${preview}${extra}`,
      fix: 'Pin third-party Actions to a full 40-character commit SHA (e.g. `uses: org/action@<sha> # v2`) to prevent supply-chain tag hijacking.',
    });
  }

  return findings;
}

/**
 * Deterministic CI/CD supply-chain scanner for .github/workflows/*.yml files.
 */
export function scanGitHubWorkflows(
  workflows: WorkflowFile[]
): SecurityFinding[] {
  const all: SecurityFinding[] = [];
  for (const wf of workflows) {
    all.push(...scanWorkflowFile(wf));
  }
  return all;
}
