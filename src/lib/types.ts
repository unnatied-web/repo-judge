export type SupportedLanguage =
  | 'ts'
  | 'tsx'
  | 'js'
  | 'jsx'
  | 'py'
  | 'java'
  | 'other';

export interface SourceFile {
  path: string; // normalized POSIX path, e.g. "src/lib/scorer.ts"
  content: string;
  language: SupportedLanguage;
  lineCount: number;
}

export interface DependencyEdge {
  source: string;
  target: string;
  isCycle: boolean;
}

export interface GraphNodeReport {
  path: string;
  inDegree: number;
  outDegree: number;
  isEntryPoint: boolean;
  isOrphan: boolean;
  inCycle: boolean;
}

export interface DependencyGraphResult {
  nodes: GraphNodeReport[];
  edges: DependencyEdge[];
  cycles: string[][];
  orphans: string[];
}

export interface FileComplexity {
  path: string;
  language: SupportedLanguage;
  analysisMode: 'ast' | 'heuristic';
  cyclomaticComplexity: number;
  cognitiveComplexity?: number;
  maxNestingDepth: number;
  lineCount: number;
  fanIn: number;
  fanOut: number;
  offenderScore: number;
}

export interface UnusedExportItem {
  file: string;
  symbol: string;
  kind: 'function' | 'variable' | 'class' | 'type' | 'enum';
  line: number;
}

export interface UnusedExportReport {
  totalExports: number;
  unusedCount: number;
  unusedExports: UnusedExportItem[];
}

export interface DuplicateSample {
  fileA: string;
  fileB: string;
  startLineA: number;
  startLineB: number;
  preview: string;
}

export interface DuplicateReport {
  duplicationPercent: number;
  duplicateBlockCount: number;
  samplePairs: DuplicateSample[];
}

export interface HygieneFlags {
  hasReadme: boolean;
  readmeWordCount: number;
  hasLeakedSecrets: boolean;
  leakedSecretPaths: string[];
  hasTests: boolean;
  testFileCount: number;
  totalCommits: number;
  isSingleCommitDump: boolean;
}

export interface CommitSummary {
  sha: string;
  message: string;
  author: string;
  date: string;
}

export interface CommitDisciplineReport {
  sampledCommits: number;
  uniqueAuthors: number;
  isSoloProject: boolean;
  isSingleCommitDump: boolean;
  isBurstUpload: boolean;
  spanDays: number;
  conventionalCommitPercent: number;
  meaningfulMessagePercent: number;
  disciplineScore: number;
  flags: string[];
}

export type CalibrationProfile = 'solo' | 'team';

export type IngestionMode = 'tarball' | 'api';

export type SecuritySeverity = 'critical' | 'high' | 'medium';

export type SecurityCategory =
  | 'sensitive_files'
  | 'leaked_secrets'
  | 'client_exposure'
  | 'injection_xss'
  | 'open_zones'
  | 'dependency_cves'
  | 'cicd_supply_chain';

export type SecurityCheckStatus = 'pass' | 'warn' | 'fail';

export interface SecurityFinding {
  id: string;
  category: SecurityCategory;
  severity: SecuritySeverity;
  title: string;
  file: string;
  line?: number;
  evidence: string; // Always masked for secrets
  fix: string;
}

export interface SecurityChecklistItem {
  id: SecurityCategory;
  label: string;
  description: string;
  status: SecurityCheckStatus;
  count: number;
}

export interface SecurityReport {
  status: 'safe' | 'warning' | 'critical';
  criticalCount: number;
  highCount: number;
  mediumCount: number;
  checklist: SecurityChecklistItem[];
  findings: SecurityFinding[];
}

export type AuditTier =
  | 'Market-Ready'
  | 'Resume-Ready'
  | 'Lacking'
  | 'Total Trash';

export interface AIFixItem {
  file: string;
  issue: string;
  action: string;
}

export interface AIVerdict {
  verdict: string;
  recruiterTake: string;
  fixes: AIFixItem[];
  modelUsed: string;
}

export interface AuditReport {
  repo: string; // "owner/name"
  commitSha: string;
  analyzedFilesCount: number;
  totalSourceFiles: number;
  ingestionMode?: IngestionMode;
  cacheStatus: 'HIT' | 'MISS';
  score: number;
  tier: AuditTier;
  calibrationProfile?: CalibrationProfile;
  commitDiscipline?: CommitDisciplineReport;
  unusedExports?: UnusedExportReport;
  graph: DependencyGraphResult;
  complexities: FileComplexity[];
  worstFiles: FileComplexity[];
  duplicates: DuplicateReport;
  hygiene: HygieneFlags;
  security: SecurityReport;
  aiVerdict: AIVerdict | null;
  durationMs: number;
}

export interface WorstFileSnippet {
  path: string;
  cyclomaticComplexity: number;
  cognitiveComplexity?: number;
  maxNestingDepth: number;
  lineCount: number;
  offenderScore: number;
  codeSnippet: string;
}

export interface AIVerdictSecuritySummary {
  status: SecurityReport['status'];
  criticalCount: number;
  highCount: number;
  mediumCount: number;
  topFindings: Array<{
    severity: SecuritySeverity;
    title: string;
    file: string;
    line?: number;
  }>;
}

export interface AIVerdictInput {
  repo: string;
  score: number;
  tier: AuditTier;
  calibrationProfile?: CalibrationProfile;
  commitDiscipline?: CommitDisciplineReport;
  cycles: string[][];
  orphanCount: number;
  duplicationPercent: number;
  hygiene: HygieneFlags;
  security?: AIVerdictSecuritySummary;
  worstFiles: WorstFileSnippet[];
}

export interface AuditRequestBody {
  repoUrl: string;
  includeAI?: boolean;
}
