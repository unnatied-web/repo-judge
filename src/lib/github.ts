import type { CommitSummary, SourceFile, SupportedLanguage } from './types';
import type {
  ManifestEcosystem,
  ManifestFile,
  ManifestKind,
} from './osvScanner';
import type { WorkflowFile } from './cicdScanner';

export class GitHubError extends Error {
  status: number;

  constructor(message: string, status = 500) {
    super(message);
    this.name = 'GitHubError';
    this.status = status;
  }
}

export interface RepoHeadInfo {
  owner: string;
  repo: string;
  defaultBranch: string;
  latestCommitSha: string;
  totalCommits: number;
  commits: CommitSummary[];
}

export interface RepoContentsResult {
  allRepoPaths: string[];
  files: SourceFile[];
  totalSourceFiles: number;
  readmeContent: string | null;
  manifests: ManifestFile[];
  workflows: WorkflowFile[];
}

interface GitHubTreeItem {
  path: string;
  type: 'blob' | 'tree' | 'commit';
  size?: number;
}

interface GitHubCommitApiItem {
  sha: string;
  commit?: {
    message?: string;
    author?: {
      name?: string;
      email?: string;
      date?: string;
    };
  };
  author?: {
    login?: string;
  } | null;
}

const IGNORED_PATH_SEGMENTS = new Set([
  'node_modules',
  '.next',
  'dist',
  'build',
  'out',
  '.git',
  'coverage',
  'vendor',
  '__pycache__',
  '.venv',
  'venv',
  'target',
  '.idea',
  '.vscode',
  '.turbo',
]);

const IGNORED_FILE_PATTERNS: RegExp[] = [
  /\.min\.(js|css)$/i,
  /\.d\.ts$/i,
  /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb)$/i,
];

const WORKFLOW_FILE_REGEX = /^\.github\/workflows\/[^/]+\.ya?ml$/i;

const MAX_SINGLE_FILE_BYTES = 200_000;
const MAX_LOCKFILE_BYTES = 2_000_000; // Allow up to 2 MB lockfiles for transitive CVE scans

function getGitHubHeaders(): HeadersInit {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'RepoJudge-Static-Auditor',
  };

  const token = process.env.GITHUB_TOKEN?.trim();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  return headers;
}

export function parseGitHubUrl(rawInput: string): {
  owner: string;
  repo: string;
} {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new GitHubError('Please paste a public GitHub repository URL.', 400);
  }

  const shorthandMatch = trimmed.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  if (shorthandMatch) {
    return {
      owner: shorthandMatch[1],
      repo: shorthandMatch[2].replace(/\.git$/i, ''),
    };
  }

  let parsed: URL;
  try {
    const withProtocol = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    parsed = new URL(withProtocol);
  } catch {
    throw new GitHubError('Invalid GitHub URL format.', 400);
  }

  const hostname = parsed.hostname.replace(/^www\./i, '').toLowerCase();
  if (hostname !== 'github.com') {
    throw new GitHubError('Only public github.com repositories are supported.', 400);
  }

  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length < 2) {
    throw new GitHubError(
      'URL must include both owner and repository name (e.g. github.com/owner/repo).',
      400
    );
  }

  return {
    owner: segments[0],
    repo: segments[1].replace(/\.git$/i, ''),
  };
}

function detectLanguage(filePath: string): SupportedLanguage | null {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.tsx')) return 'tsx';
  if (lower.endsWith('.ts')) return 'ts';
  if (lower.endsWith('.jsx')) return 'jsx';
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) {
    return 'js';
  }
  if (lower.endsWith('.py')) return 'py';
  if (lower.endsWith('.java')) return 'java';
  return null;
}

function detectManifestInfo(
  filePath: string
): { ecosystem: ManifestEcosystem; kind: ManifestKind; isLockfile: boolean } | null {
  const fileName = filePath.split('/').pop()?.toLowerCase() ?? '';
  switch (fileName) {
    case 'package.json':
      return { ecosystem: 'npm', kind: 'package.json', isLockfile: false };
    case 'package-lock.json':
      return { ecosystem: 'npm', kind: 'package-lock.json', isLockfile: true };
    case 'pnpm-lock.yaml':
      return { ecosystem: 'npm', kind: 'pnpm-lock.yaml', isLockfile: true };
    case 'requirements.txt':
      return { ecosystem: 'PyPI', kind: 'requirements.txt', isLockfile: false };
    case 'poetry.lock':
      return { ecosystem: 'PyPI', kind: 'poetry.lock', isLockfile: true };
    case 'pom.xml':
      return { ecosystem: 'Maven', kind: 'pom.xml', isLockfile: false };
    default:
      return null;
  }
}

function hasIgnoredSegment(filePath: string): boolean {
  return filePath.split('/').some((part) => IGNORED_PATH_SEGMENTS.has(part));
}

function isIgnoredSourcePath(filePath: string): boolean {
  if (hasIgnoredSegment(filePath)) return true;
  return IGNORED_FILE_PATTERNS.some((pattern) => pattern.test(filePath));
}

function scoreFilePriority(filePath: string): number {
  let priority = 0;
  if (/^(src|app|lib|server|api|backend|core)\//i.test(filePath)) priority += 30;
  if (/(^|\/)(page|layout|route|index|main|app)\.(ts|tsx|js|jsx|py)$/i.test(filePath)) {
    priority += 20;
  }
  if (/\.(test|spec)\./i.test(filePath)) priority -= 15;
  const depth = filePath.split('/').length;
  priority -= depth;
  return priority;
}

async function fetchGitHubJson<T>(url: string): Promise<T> {
  const res = await fetch(url, {
    headers: getGitHubHeaders(),
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  });

  if (res.status === 404) {
    throw new GitHubError(
      'Repository not found (make sure it exists and is Public).',
      404
    );
  }

  if (res.status === 403 || res.status === 429) {
    const remaining = res.headers.get('x-ratelimit-remaining');
    if (remaining === '0') {
      throw new GitHubError(
        'GitHub API rate limit reached (60/hr without a token). Add a free GITHUB_TOKEN in .env.local for 5,000/hr.',
        429
      );
    }
    throw new GitHubError('GitHub temporarily blocked the request. Try again shortly.', res.status);
  }

  if (!res.ok) {
    throw new GitHubError(`GitHub API error (${res.status}).`, res.status);
  }

  return (await res.json()) as T;
}

export async function fetchRepoHead(
  owner: string,
  repo: string
): Promise<RepoHeadInfo> {
  const repoMeta = await fetchGitHubJson<{
    default_branch: string;
    private: boolean;
  }>(`https://api.github.com/repos/${owner}/${repo}`);

  const defaultBranch = repoMeta.default_branch || 'main';

  const rawCommits = await fetchGitHubJson<GitHubCommitApiItem[]>(
    `https://api.github.com/repos/${owner}/${repo}/commits?sha=${encodeURIComponent(
      defaultBranch
    )}&per_page=30`
  );

  if (!Array.isArray(rawCommits) || rawCommits.length === 0) {
    throw new GitHubError('This repository has no commits to analyze.', 400);
  }

  const commits: CommitSummary[] = rawCommits.map((item) => ({
    sha: item.sha,
    message: item.commit?.message ?? '',
    author:
      item.author?.login ||
      item.commit?.author?.name ||
      item.commit?.author?.email ||
      'unknown',
    date: item.commit?.author?.date ?? '',
  }));

  return {
    owner,
    repo,
    defaultBranch,
    latestCommitSha: commits[0].sha,
    totalCommits: commits.length,
    commits,
  };
}

async function fetchRawText(
  owner: string,
  repo: string,
  commitSha: string,
  filePath: string
): Promise<string | null> {
  const encodedPath = filePath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');

  const url = `https://raw.githubusercontent.com/${owner}/${repo}/${commitSha}/${encodedPath}`;

  try {
    const res = await fetch(url, {
      cache: 'no-store',
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

export async function fetchRepoContents(
  head: RepoHeadInfo,
  maxFiles = 35
): Promise<RepoContentsResult> {
  const treeData = await fetchGitHubJson<{
    tree: GitHubTreeItem[];
    truncated: boolean;
  }>(
    `https://api.github.com/repos/${head.owner}/${head.repo}/git/trees/${head.latestCommitSha}?recursive=1`
  );

  const blobs = (treeData.tree ?? []).filter((item) => item.type === 'blob');
  const allRepoPaths = blobs.map((item) => item.path);

  const readmeItem = blobs.find((item) =>
    /^readme(\.md|\.txt)?$/i.test(item.path)
  );

  // Locate up to 6 manifests + transitive lockfiles (root-first)
  const manifestItems = blobs
    .filter((item) => {
      if (hasIgnoredSegment(item.path)) return false;
      const info = detectManifestInfo(item.path);
      if (!info) return false;
      const maxBytes = info.isLockfile
        ? MAX_LOCKFILE_BYTES
        : MAX_SINGLE_FILE_BYTES;
      return (item.size ?? 0) <= maxBytes;
    })
    .sort((a, b) => a.path.split('/').length - b.path.split('/').length)
    .slice(0, 6);

  // Locate up to 8 GitHub Actions workflow files for CI/CD supply-chain auditing
  const workflowItems = blobs
    .filter(
      (item) =>
        WORKFLOW_FILE_REGEX.test(item.path) &&
        (item.size ?? 0) <= MAX_SINGLE_FILE_BYTES
    )
    .slice(0, 8);

  const eligibleSources = blobs.filter((item) => {
    if (isIgnoredSourcePath(item.path)) return false;
    if ((item.size ?? 0) > MAX_SINGLE_FILE_BYTES) return false;
    return detectLanguage(item.path) !== null;
  });

  const totalSourceFiles = eligibleSources.length;

  const selectedItems = [...eligibleSources]
    .sort((a, b) => scoreFilePriority(b.path) - scoreFilePriority(a.path))
    .slice(0, maxFiles);

  const readmePromise = readmeItem
    ? fetchRawText(head.owner, head.repo, head.latestCommitSha, readmeItem.path)
    : Promise.resolve(null);

  const manifestsPromise = Promise.all(
    manifestItems.map(async (item): Promise<ManifestFile | null> => {
      const info = detectManifestInfo(item.path);
      if (!info) return null;
      const content = await fetchRawText(
        head.owner,
        head.repo,
        head.latestCommitSha,
        item.path
      );
      if (content === null) return null;
      return {
        path: item.path,
        content,
        ecosystem: info.ecosystem,
        kind: info.kind,
      };
    })
  ).then((list) => list.filter((m): m is ManifestFile => m !== null));

  const workflowsPromise = Promise.all(
    workflowItems.map(async (item): Promise<WorkflowFile | null> => {
      const content = await fetchRawText(
        head.owner,
        head.repo,
        head.latestCommitSha,
        item.path
      );
      if (content === null) return null;
      return { path: item.path, content };
    })
  ).then((list) => list.filter((w): w is WorkflowFile => w !== null));

  const files: SourceFile[] = [];
  const BATCH_SIZE = 8;

  for (let i = 0; i < selectedItems.length; i += BATCH_SIZE) {
    const batch = selectedItems.slice(i, i + BATCH_SIZE);
    const results = await Promise.all(
      batch.map(async (item): Promise<SourceFile | null> => {
        const language = detectLanguage(item.path);
        if (!language) return null;

        const content = await fetchRawText(
          head.owner,
          head.repo,
          head.latestCommitSha,
          item.path
        );
        if (content === null) return null;

        return {
          path: item.path,
          content,
          language,
          lineCount: content.split(/\r?\n/).length,
        };
      })
    );

    for (const file of results) {
      if (file) files.push(file);
    }
  }

  const [readmeContent, manifests, workflows] = await Promise.all([
    readmePromise,
    manifestsPromise,
    workflowsPromise,
  ]);

  return {
    allRepoPaths,
    files,
    totalSourceFiles,
    readmeContent,
    manifests,
    workflows,
  };
}
