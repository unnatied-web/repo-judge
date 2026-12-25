import { describe, expect, it } from 'vitest';
import { scanGitHubWorkflows } from '../src/lib/cicdScanner';
import {
  parsePackageLockJson,
  parsePnpmLockYaml,
  parsePoetryLock,
} from '../src/lib/osvScanner';

describe('v3 CI/CD supply-chain scanner', () => {
  it('flags Pwn Request, script injection, write-all tokens, and unpinned third-party Actions', () => {
    const findings = scanGitHubWorkflows([
      {
        path: '.github/workflows/ci.yml',
        content: [
          'name: CI',
          'on: [pull_request_target]',
          'permissions: write-all',
          'jobs:',
          '  test:',
          '    runs-on: ubuntu-latest',
          '    steps:',
          '      - uses: actions/checkout@v4',
          '        with:',
          '          ref: ${{ github.event.pull_request.head.sha }}',
          '      - uses: tj-actions/changed-files@v45',
          '      - name: Print title',
          '        run: |',
          '          echo "${{ github.event.pull_request.title }}"',
        ].join('\n'),
      },
    ]);

    const ids = findings.map((f) => f.id);
    expect(ids).toContain('cicd-pwn-request');
    expect(ids).toContain('cicd-write-all');
    expect(ids).toContain('cicd-unpinned-action');
    expect(ids.some((id) => id.startsWith('cicd-script-injection'))).toBe(true);
  });

  it('passes hardened workflows with least-privilege permissions and SHA-pinned Actions', () => {
    const findings = scanGitHubWorkflows([
      {
        path: '.github/workflows/safe.yml',
        content: [
          'name: Safe',
          'on: [push]',
          'permissions:',
          '  contents: read',
          'jobs:',
          '  build:',
          '    runs-on: ubuntu-latest',
          '    steps:',
          '      - uses: actions/checkout@v4',
          '      - uses: thirdparty/lint@0123456789abcdef0123456789abcdef01234567',
          '      - run: npm test',
        ].join('\n'),
      },
    ]);

    expect(findings).toHaveLength(0);
  });
});

describe('v3 transitive lockfile parsers', () => {
  it('parses npm package-lock.json v3 transitive packages', () => {
    const lock = JSON.stringify({
      lockfileVersion: 3,
      packages: {
        '': { name: 'app', version: '1.0.0' },
        'node_modules/express': { version: '4.18.2' },
        'node_modules/express/node_modules/qs': { version: '6.11.0' },
        'node_modules/@types/node': { version: '22.12.0' },
      },
    });

    const deps = parsePackageLockJson(lock, 'package-lock.json');
    expect(deps).toEqual([
      { name: 'express', version: '4.18.2', ecosystem: 'npm', manifestPath: 'package-lock.json', isTransitive: false },
      { name: 'qs', version: '6.11.0', ecosystem: 'npm', manifestPath: 'package-lock.json', isTransitive: true },
      { name: '@types/node', version: '22.12.0', ecosystem: 'npm', manifestPath: 'package-lock.json', isTransitive: false },
    ]);
  });

  it('parses pnpm-lock.yaml v9 and v6 packages', () => {
    const yaml = [
      'lockfileVersion: "9.0"',
      'packages:',
      "  'lodash@4.17.20':",
      '    resolution: {integrity: sha512-abc}',
      "  '@babel/traverse@7.22.0(react@18.2.0)':",
      '    resolution: {integrity: sha512-def}',
      'snapshots:',
      '  foo: bar',
    ].join('\n');

    const deps = parsePnpmLockYaml(yaml, 'pnpm-lock.yaml');
    expect(deps).toEqual([
      { name: 'lodash', version: '4.17.20', ecosystem: 'npm', manifestPath: 'pnpm-lock.yaml', isTransitive: true },
      { name: '@babel/traverse', version: '7.22.0', ecosystem: 'npm', manifestPath: 'pnpm-lock.yaml', isTransitive: true },
    ]);
  });

  it('parses Python poetry.lock packages', () => {
    const toml = [
      '[[package]]',
      'name = "urllib3"',
      'version = "1.26.15"',
      '',
      '[[package]]',
      'name = "fastapi"',
      'version = "0.115.0"',
    ].join('\n');

    const deps = parsePoetryLock(toml, 'poetry.lock');
    expect(deps).toEqual([
      { name: 'urllib3', version: '1.26.15', ecosystem: 'PyPI', manifestPath: 'poetry.lock', isTransitive: true },
      { name: 'fastapi', version: '0.115.0', ecosystem: 'PyPI', manifestPath: 'poetry.lock', isTransitive: true },
    ]);
  });
});
