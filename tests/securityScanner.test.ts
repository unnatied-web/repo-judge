import { describe, expect, it } from 'vitest';
import { analyzeRepoSecurity } from '../src/lib/dsa/securityScanner';
import type { SourceFile } from '../src/lib/types';

function makeFile(path: string, content: string): SourceFile {
  return {
    path,
    content,
    language: 'ts',
    lineCount: content.split('\n').length,
  };
}

describe('analyzeRepoSecurity (DevSecOps Gate)', () => {
  it('passes all 5 checks on a clean repository', () => {
    const report = analyzeRepoSecurity({
      allRepoPaths: ['.gitignore', '.env.example', 'src/app/page.tsx'],
      files: [
        makeFile(
          'src/app/page.tsx',
          'export default function Page() { return "hello"; }'
        ),
      ],
    });

    expect(report.status).toBe('safe');
    expect(report.criticalCount).toBe(0);
    expect(report.findings).toHaveLength(0);
    expect(report.checklist.every((item) => item.status === 'pass')).toBe(true);
  });

  it('flags committed .env and private key files as critical', () => {
    const report = analyzeRepoSecurity({
      allRepoPaths: ['.gitignore', '.env.local', 'certs/server.pem'],
      files: [],
    });

    expect(report.status).toBe('critical');
    expect(report.criticalCount).toBeGreaterThanOrEqual(2);
    const sensitiveCheck = report.checklist.find(
      (c) => c.id === 'sensitive_files'
    );
    expect(sensitiveCheck?.status).toBe('fail');
  });

  it('detects and masks hardcoded provider API keys', () => {
    const fakeAws = 'AKIA' + 'IOSFODNN7EXAMPLE';
    const fakeGroq = 'gsk_' + 'AbCdEfGhIjKlMnOpQrStUvWxYz12';

    const report = analyzeRepoSecurity({
      allRepoPaths: ['.gitignore', 'src/config.ts'],
      files: [
        makeFile(
          'src/config.ts',
          `export const cfg = { a: "${fakeAws}", b: "${fakeGroq}" };`
        ),
      ],
    });

    expect(report.status).toBe('critical');
    const secretFindings = report.findings.filter(
      (f) => f.category === 'leaked_secrets'
    );
    expect(secretFindings.length).toBeGreaterThanOrEqual(2);
    for (const finding of secretFindings) {
      expect(finding.evidence).toContain('****');
      expect(finding.evidence).not.toBe(fakeAws);
      expect(finding.evidence).not.toBe(fakeGroq);
    }
  });

  it('catches server secrets exposed via public browser env prefixes', () => {
    const badEnv = 'NEXT_' + 'PUBLIC_STRIPE_SECRET_KEY';
    const report = analyzeRepoSecurity({
      allRepoPaths: ['.gitignore', 'src/client.ts'],
      files: [
        makeFile('src/client.ts', `const k = process.env.${badEnv};`),
      ],
    });

    expect(report.status).toBe('critical');
    const clientCheck = report.checklist.find(
      (c) => c.id === 'client_exposure'
    );
    expect(clientCheck?.status).toBe('fail');
  });

  it('flags SAST injection sinks and disabled TLS open zones', () => {
    const evalCall = 'ev' + 'al(userInput)';
    const tlsOff = 'NODE_TLS_REJECT' + '_UNAUTHORIZED = "0"';

    const report = analyzeRepoSecurity({
      allRepoPaths: ['.gitignore', 'src/unsafe.ts'],
      files: [
        makeFile(
          'src/unsafe.ts',
          `process.env.${tlsOff};\nexport function run(userInput: string) { return ${evalCall}; }`
        ),
      ],
    });

    expect(report.status).toBe('critical');
    expect(
      report.findings.some((f) => f.category === 'injection_xss')
    ).toBe(true);
    expect(
      report.findings.some((f) => f.category === 'open_zones')
    ).toBe(true);
  });
});
