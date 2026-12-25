import type {
  SecurityCategory,
  SecurityChecklistItem,
  SecurityCheckStatus,
  SecurityFinding,
  SecurityReport,
  SecuritySeverity,
  SourceFile,
} from '../types';

export interface SecurityScanInput {
  allRepoPaths: string[];
  files: SourceFile[];
  extraFindings?: SecurityFinding[];
}

type AddFindingFn = (finding: SecurityFinding) => void;

const MAX_FINDINGS = 35;

const SAFE_ENV_TEMPLATE_REGEX = /\.(example|sample|template|dist)$/i;
const COMMITTED_ENV_REGEX = /(^|\/)\.env(\.[^/]+)?$/i;
const PRIVATE_KEY_FILE_REGEX =
  /(^|\/)(?:id_rsa|id_dsa|id_ed25519|id_ecdsa|.*\.(?:pem|key|p12|pfx|jks))$/i;
const CREDENTIAL_DOC_REGEX =
  /(^|\/)(?:serviceAccountKey\.json|firebase-adminsdk[^/]*\.json|credentials\.json|secrets\.(?:json|ya?ml|toml)|\.npmrc|\.pypirc|\.netrc|\.htpasswd)$/i;
const RAW_DB_OR_BACKUP_REGEX = /\.(?:sqlite|sqlite3|db|mdb|bak|dump)$/i;
const SQL_DUMP_REGEX = /\.sql$/i;
const SAFE_SQL_PATH_REGEX = /(?:schema|migration|migrations|seed|init|setup)/i;

const PLACEHOLDER_REGEX =
  /(?:your_|paste_|example|sample|changeme|placeholder|dummy|test_key|fake_|xxxx|replace_me|todo)/i;

interface SecretPatternRule {
  id: string;
  title: string;
  severity: SecuritySeverity;
  pattern: RegExp;
  fix: string;
}

const SECRET_RULES: SecretPatternRule[] = [
  {
    id: 'secret-aws',
    title: 'Hardcoded AWS Access Key ID',
    severity: 'critical',
    pattern: new RegExp('\\b' + 'AKIA' + '[0-9A-Z]{16}\\b'),
    fix: 'Revoke this IAM key immediately, rotate credentials, and inject via server-side environment variables.',
  },
  {
    id: 'secret-stripe',
    title: 'Hardcoded Stripe Live Secret Key',
    severity: 'critical',
    pattern: new RegExp('\\b' + '(?:sk|rk)_live_' + '[0-9A-Za-z]{20,}\\b'),
    fix: 'Roll the Stripe key in your dashboard immediately and store it strictly in server-side env vars.',
  },
  {
    id: 'secret-groq',
    title: 'Hardcoded Groq API Key',
    severity: 'critical',
    pattern: new RegExp('\\b' + 'gsk_' + '[A-Za-z0-9]{20,}\\b'),
    fix: 'Delete this Groq key from console.groq.com, generate a new one, and load it from process.env.GROQ_API_KEY.',
  },
  {
    id: 'secret-google',
    title: 'Hardcoded Google / Gemini API Key',
    severity: 'critical',
    pattern: new RegExp(
      '(?:\\b' +
        'AIza' +
        '[0-9A-Za-z\\-_]{35}\\b|\\b' +
        'AQ\\.' +
        '[0-9A-Za-z\\-_]{30,}\\b)'
    ),
    fix: 'Revoke this key in Google AI Studio / Cloud Console and move it to a gitignored .env.local file.',
  },
  {
    id: 'secret-openai',
    title: 'Hardcoded OpenAI / Anthropic API Key',
    severity: 'critical',
    pattern: new RegExp(
      '\\b' + 'sk-(?:proj-|ant-)?' + '[A-Za-z0-9\\-_]{24,}\\b'
    ),
    fix: 'Rotate the leaked API key immediately and never commit provider tokens in source code.',
  },
  {
    id: 'secret-github',
    title: 'Hardcoded GitHub Personal Access Token',
    severity: 'critical',
    pattern: new RegExp(
      '(?:\\b' +
        'ghp_' +
        '[A-Za-z0-9]{36}\\b|\\b' +
        'github_pat_' +
        '[A-Za-z0-9_]{22,}\\b)'
    ),
    fix: 'Revoke this token in GitHub Developer Settings and use a fine-grained read-only token via env vars.',
  },
  {
    id: 'secret-private-key',
    title: 'Embedded Cryptographic Private Key',
    severity: 'critical',
    pattern: new RegExp('-----BEGIN (?:RSA |EC |OPENSSH )?' + 'PRIVATE KEY-----'),
    fix: 'Remove the private key from Git history, rotate the keypair, and mount secrets at runtime.',
  },
  {
    id: 'secret-db-uri',
    title: 'Database Connection URI With Embedded Password',
    severity: 'critical',
    pattern:
      /\b(?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|redis):\/\/[^:\s'"/]+:[^@\s'"/]{4,}@[^\s'"]+/i,
    fix: 'Rotate the database password and move the connection string to process.env.DATABASE_URL.',
  },
];

interface CodePatternRule {
  id: string;
  category: SecurityCategory;
  severity: SecuritySeverity;
  title: string;
  pattern: RegExp;
  fix: string;
}

const CODE_RULES: CodePatternRule[] = [
  {
    id: 'client-secret-env',
    category: 'client_exposure',
    severity: 'critical',
    title: 'Server Secret Exposed to Browser Bundle (Public Env Prefix)',
    pattern: new RegExp(
      '\\b(?:NEXT_PUBLIC|VITE|REACT_APP|NUXT_PUBLIC)_[A-Z0-9_]*(?:SECRET|PRIVATE|PASSWORD|SERVICE_ROLE|API_KEY|TOKEN|DATABASE_URL|GROQ|GEMINI|OPENAI|STRIPE_SECRET)[A-Z0-9_]*\\b'
    ),
    fix: 'Remove the public prefix and read this secret strictly inside server-side API routes or server actions.',
  },
  {
    id: 'rce-eval',
    category: 'injection_xss',
    severity: 'critical',
    title: 'Dynamic Code Execution Sink (Code Injection Risk)',
    pattern: new RegExp(
      '(?:\\b' + 'eval' + '\\s*\\(|\\bnew\\s+' + 'Function' + '\\s*\\()'
    ),
    fix: 'Eliminate dynamic code execution; parse structured data with JSON.parse() or explicit lookup maps.',
  },
  {
    id: 'rce-shell',
    category: 'injection_xss',
    severity: 'critical',
    title: 'OS Shell Command Execution Risk',
    pattern: new RegExp(
      '(?:\\bchild_process\\s*\\.\\s*exec\\s*\\(|\\bos\\.' +
        'system' +
        '\\s*\\(|shell\\s*=\\s*True|\\bpickle\\.' +
        'loads' +
        '\\s*\\()'
    ),
    fix: 'Use execFile/spawn with argument arrays (shell: false) and JSON instead of unsafe deserialization.',
  },
  {
    id: 'xss-dom-sink',
    category: 'injection_xss',
    severity: 'high',
    title: 'Unsanitized HTML Injection Sink (XSS Risk)',
    pattern: new RegExp(
      '(?:' +
        'dangerously' +
        'SetInnerHTML|\\.' +
        'innerHTML' +
        '\\s*=|\\bdocument\\.' +
        'write' +
        '\\s*\\()'
    ),
    fix: 'Render plain text via JSX/textContent, or sanitize HTML strictly with DOMPurify before rendering.',
  },
  {
    id: 'sqli-interpolation',
    category: 'injection_xss',
    severity: 'high',
    title: 'Interpolated SQL Query (SQL Injection Risk)',
    pattern: new RegExp(
      '(?:`[^`]*\\b(?:SELECT|INSERT|UPDATE|DELETE)\\b[^`]*\\$\\{|f[\'"][^\'"]*\\b(?:SELECT|INSERT|UPDATE|DELETE)\\b[^\'"]*\\{)',
      'i'
    ),
    fix: 'Replace string interpolation with parameterized queries / prepared statements ($1, ?, or ORM bindings).',
  },
  {
    id: 'open-tls-disabled',
    category: 'open_zones',
    severity: 'high',
    title: 'TLS / SSL Certificate Verification Disabled',
    pattern: new RegExp(
      '(?:' +
        'NODE_TLS_REJECT' +
        '_UNAUTHORIZED\\s*=\\s*[\'"]?0|rejectUnauthorized\\s*:\\s*false|\\bverify\\s*=\\s*False\\b)'
    ),
    fix: 'Never disable TLS verification in application code; fix the certificate chain instead.',
  },
  {
    id: 'open-cors-wildcard',
    category: 'open_zones',
    severity: 'medium',
    title: 'Permissive Wildcard CORS Policy ("*")',
    pattern: new RegExp(
      '(?:[\'"]Access-Control-Allow-Origin[\'"]\\s*[:,]\\s*[\'"]\\*[\'"]|\\borigin\\s*:\\s*[\'"]\\*[\'"])'
    ),
    fix: 'Restrict CORS origins to an explicit allowlist of trusted frontend domains instead of "*".',
  },
  {
    id: 'open-hardcoded-jwt',
    category: 'open_zones',
    severity: 'high',
    title: 'Hardcoded Signing Secret / Weak Auth Fallback',
    pattern: new RegExp(
      '(?:JWT_SECRET|SESSION_SECRET|AUTH_SECRET)[^\\n]*(?:\\|\\||\\?\\?)\\s*[\'"][^\'"]{2,}[\'"]'
    ),
    fix: 'Fail fast on startup if auth secrets are missing instead of falling back to a hardcoded string.',
  },
  {
    id: 'open-http-endpoint',
    category: 'open_zones',
    severity: 'medium',
    title: 'Unencrypted External HTTP Endpoint',
    pattern:
      /['"]http:\/\/(?!localhost\b|127\.0\.0\.1\b|0\.0\.0\.0\b|example\.com\b|www\.w3\.org\b|schemas\.)[a-z0-9.-]+\.[a-z]{2,}/i,
    fix: 'Switch external API/webhook URLs from http:// to https:// to prevent man-in-the-middle tampering.',
  },
];

const SECRET_ASSIGNMENT_REGEX =
  /\b(?:api[_-]?key|secret(?:[_-]?key)?|access[_-]?token|auth[_-]?token|private[_-]?key|jwt[_-]?secret|signing[_-]?key|password|passwd)\b\s*[:=]\s*['"]([A-Za-z0-9+/=_\-.]{20,120})['"]/i;

const SEVERITY_RANK: Record<SecuritySeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
};

const CHECKLIST_META: Array<{
  id: SecurityCategory;
  label: string;
  description: string;
}> = [
  {
    id: 'sensitive_files',
    label: 'Sensitive Docs & Open Files',
    description:
      'Checks for committed .env files, private keys, cloud credential JSONs, and raw DB dumps.',
  },
  {
    id: 'leaked_secrets',
    label: 'API Keys & High-Entropy Secrets',
    description:
      'Scans source files with provider signatures + Shannon entropy to catch leaked tokens.',
  },
  {
    id: 'client_exposure',
    label: 'Client Bundle Secret Isolation',
    description:
      'Flags server secrets accidentally prefixed with NEXT_PUBLIC_ / VITE_ / REACT_APP_.',
  },
  {
    id: 'injection_xss',
    label: 'Injection, XSS & RCE Protection',
    description:
      'Detects unsafe eval/shell sinks, SQL string interpolation, and unsanitized HTML injection.',
  },
  {
    id: 'open_zones',
    label: 'Transport, Auth & Open CORS Zones',
    description:
      'Catches disabled TLS checks, wildcard CORS, hardcoded JWT fallbacks, and plain HTTP APIs.',
  },
  {
    id: 'dependency_cves',
    label: 'Direct & Transitive CVEs (OSV.dev)',
    description:
      'Queries OSV.dev across manifests and lockfiles (package-lock, pnpm-lock, poetry.lock, pom.xml).',
  },
  {
    id: 'cicd_supply_chain',
    label: 'CI/CD Supply-Chain Hardening',
    description:
      'Audits .github/workflows for Pwn Requests, script injection, write-all tokens, and unpinned Actions.',
  },
];

const COMMENT_PREFIXES = ['//', '#', '*', '/*', '<!--'];

function computeShannonEntropy(str: string): number {
  if (!str.length) return 0;
  const freq = new Map<string, number>();
  for (const ch of str) {
    freq.set(ch, (freq.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  const len = str.length;
  for (const count of freq.values()) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function maskSecret(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length <= 10) return '****';
  return `${trimmed.slice(0, 4)}****${trimmed.slice(-4)}`;
}

function isCommentOnlyLine(line: string): boolean {
  const trimmed = line.trim();
  return COMMENT_PREFIXES.some((prefix) => trimmed.startsWith(prefix));
}

function inspectRepoPath(path: string, addFinding: AddFindingFn): void {
  if (COMMITTED_ENV_REGEX.test(path) && !SAFE_ENV_TEMPLATE_REGEX.test(path)) {
    addFinding({
      id: 'file-env',
      category: 'sensitive_files',
      severity: 'critical',
      title: 'Committed Environment File (.env)',
      file: path,
      evidence: path,
      fix: 'Remove this file from Git (`git rm --cached`), add `.env*` to `.gitignore`, and rotate all keys inside it.',
    });
    return;
  }

  if (PRIVATE_KEY_FILE_REGEX.test(path)) {
    addFinding({
      id: 'file-private-key',
      category: 'sensitive_files',
      severity: 'critical',
      title: 'Committed Private Key / Certificate File',
      file: path,
      evidence: path,
      fix: 'Delete this key file from version control, revoke the certificate/keypair, and store it in a secret manager.',
    });
    return;
  }

  if (CREDENTIAL_DOC_REGEX.test(path)) {
    addFinding({
      id: 'file-credential-doc',
      category: 'sensitive_files',
      severity: 'critical',
      title: 'Committed Credential / Service Account Document',
      file: path,
      evidence: path,
      fix: 'Revoke the exposed service account or token immediately and load credentials from environment secrets.',
    });
    return;
  }

  if (RAW_DB_OR_BACKUP_REGEX.test(path)) {
    addFinding({
      id: 'file-raw-db',
      category: 'sensitive_files',
      severity: 'high',
      title: 'Committed Local Database or Backup File',
      file: path,
      evidence: path,
      fix: 'Exclude local database files and backups via .gitignore so user records are never exposed publicly.',
    });
    return;
  }

  if (SQL_DUMP_REGEX.test(path) && !SAFE_SQL_PATH_REGEX.test(path)) {
    addFinding({
      id: 'file-sql-dump',
      category: 'sensitive_files',
      severity: 'medium',
      title: 'Potential SQL Dump Committed to Repo',
      file: path,
      evidence: path,
      fix: 'Verify this SQL file contains only schema definitions and no real user data or credentials.',
    });
  }
}

function scanKnownSecrets(
  line: string,
  lineNumber: number,
  filePath: string,
  addFinding: AddFindingFn
): void {
  for (const rule of SECRET_RULES) {
    const match = line.match(rule.pattern);
    if (!match) continue;
    addFinding({
      id: rule.id,
      category: 'leaked_secrets',
      severity: rule.severity,
      title: rule.title,
      file: filePath,
      line: lineNumber,
      evidence: maskSecret(match[0]),
      fix: rule.fix,
    });
  }
}

function scanHighEntropyLiteral(
  line: string,
  lineNumber: number,
  filePath: string,
  addFinding: AddFindingFn
): void {
  const assignMatch = line.match(SECRET_ASSIGNMENT_REGEX);
  const candidate = assignMatch?.[1];
  if (!candidate) return;

  const isNonSecret =
    candidate.includes('/') ||
    candidate.startsWith('http') ||
    PLACEHOLDER_REGEX.test(candidate);
  if (isNonSecret) return;

  const entropy = computeShannonEntropy(candidate);
  if (entropy < 4.2) return;

  addFinding({
    id: 'secret-high-entropy',
    category: 'leaked_secrets',
    severity: 'high',
    title: `High-Entropy Secret Literal (H = ${entropy.toFixed(2)} bits)`,
    file: filePath,
    line: lineNumber,
    evidence: maskSecret(candidate),
    fix: 'Move this secret literal into an environment variable and rotate the credential if already pushed.',
  });
}

function scanCodeRules(
  line: string,
  lineNumber: number,
  filePath: string,
  addFinding: AddFindingFn
): void {
  for (const rule of CODE_RULES) {
    if (!rule.pattern.test(line)) continue;
    addFinding({
      id: rule.id,
      category: rule.category,
      severity: rule.severity,
      title: rule.title,
      file: filePath,
      line: lineNumber,
      evidence: line.trim().slice(0, 110),
      fix: rule.fix,
    });
  }
}

function scanSourceLine(
  line: string,
  lineNumber: number,
  filePath: string,
  addFinding: AddFindingFn
): void {
  if (!line.trim()) return;
  scanKnownSecrets(line, lineNumber, filePath, addFinding);
  if (isCommentOnlyLine(line)) return;
  scanHighEntropyLiteral(line, lineNumber, filePath, addFinding);
  scanCodeRules(line, lineNumber, filePath, addFinding);
}

function scanSourceFile(file: SourceFile, addFinding: AddFindingFn): void {
  file.content
    .split(/\r?\n/)
    .forEach((line, idx) => scanSourceLine(line, idx + 1, file.path, addFinding));
}

function buildChecklist(findings: SecurityFinding[]): SecurityChecklistItem[] {
  return CHECKLIST_META.map((meta) => {
    const matching = findings.filter((f) => f.category === meta.id);
    const hasCritical = matching.some((f) => f.severity === 'critical');
    const status: SecurityCheckStatus =
      matching.length === 0 ? 'pass' : hasCritical ? 'fail' : 'warn';

    return {
      id: meta.id,
      label: meta.label,
      description: meta.description,
      status,
      count: matching.length,
    };
  });
}

export function analyzeRepoSecurity(input: SecurityScanInput): SecurityReport {
  const { allRepoPaths, files, extraFindings = [] } = input;
  const findings: SecurityFinding[] = [];
  const seenKeys = new Set<string>();

  const addFinding: AddFindingFn = (finding) => {
    const dedupeKey = `${finding.id}::${finding.file}`;
    if (seenKeys.has(dedupeKey)) return;
    seenKeys.add(dedupeKey);
    findings.push(finding);
  };

  allRepoPaths.forEach((path) => inspectRepoPath(path, addFinding));

  const hasGitignore = allRepoPaths.some((p) => /(^|\/)\.gitignore$/i.test(p));
  if (!hasGitignore && allRepoPaths.length > 0) {
    addFinding({
      id: 'file-missing-gitignore',
      category: 'sensitive_files',
      severity: 'medium',
      title: 'Missing .gitignore File',
      file: '(repo root)',
      evidence: 'No .gitignore detected in repository root',
      fix: 'Add a .gitignore blocking .env*, node_modules, build artifacts, and local secret files.',
    });
  }

  files.forEach((file) => scanSourceFile(file, addFinding));
  extraFindings.forEach((finding) => addFinding(finding));

  findings.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);

  const criticalCount = findings.filter((f) => f.severity === 'critical').length;
  const highCount = findings.filter((f) => f.severity === 'high').length;
  const mediumCount = findings.filter((f) => f.severity === 'medium').length;

  const status: SecurityReport['status'] =
    criticalCount > 0 ? 'critical' : findings.length > 0 ? 'warning' : 'safe';

  return {
    status,
    criticalCount,
    highCount,
    mediumCount,
    checklist: buildChecklist(findings),
    findings: findings.slice(0, MAX_FINDINGS),
  };
}
