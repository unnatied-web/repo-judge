import { describe, expect, it } from 'vitest';
import {
  extractDependencies,
  parsePackageJson,
  parsePomXml,
  parseRequirementsTxt,
} from '../src/lib/osvScanner';

describe('osvScanner manifest parsers', () => {
  it('parses npm dependencies and skips non-concrete versions', () => {
    const pkg = JSON.stringify({
      dependencies: {
        next: '^14.2.3',
        lodash: '4.17.20',
        localPkg: 'workspace:*',
      },
      devDependencies: {
        vitest: '~2.1.0',
      },
    });

    const deps = parsePackageJson(pkg, 'package.json');
    expect(deps).toEqual([
      { name: 'next', version: '14.2.3', ecosystem: 'npm', manifestPath: 'package.json' },
      { name: 'lodash', version: '4.17.20', ecosystem: 'npm', manifestPath: 'package.json' },
      { name: 'vitest', version: '2.1.0', ecosystem: 'npm', manifestPath: 'package.json' },
    ]);
  });

  it('parses Python requirements.txt with extras and comments', () => {
    const reqs = [
      '# Core web stack',
      'fastapi[standard]==0.115.0',
      'requests>=2.31.0 # HTTP client',
      '-r base.txt',
    ].join('\n');

    const deps = parseRequirementsTxt(reqs, 'requirements.txt');
    expect(deps).toEqual([
      { name: 'fastapi', version: '0.115.0', ecosystem: 'PyPI', manifestPath: 'requirements.txt' },
      { name: 'requests', version: '2.31.0', ecosystem: 'PyPI', manifestPath: 'requirements.txt' },
    ]);
  });

  it('parses Maven pom.xml dependencies and skips unresolved property versions', () => {
    const pom = `
      <dependencies>
        <dependency>
          <groupId>org.apache.logging.log4j</groupId>
          <artifactId>log4j-core</artifactId>
          <version>2.14.1</version>
        </dependency>
        <dependency>
          <groupId>org.springframework.boot</groupId>
          <artifactId>spring-boot-starter</artifactId>
          <version>\${spring.version}</version>
        </dependency>
      </dependencies>
    `;

    const deps = parsePomXml(pom, 'pom.xml');
    expect(deps).toEqual([
      {
        name: 'org.apache.logging.log4j:log4j-core',
        version: '2.14.1',
        ecosystem: 'Maven',
        manifestPath: 'pom.xml',
      },
    ]);
  });

  it('deduplicates identical packages across manifests', () => {
    const deps = extractDependencies([
      { path: 'package.json', ecosystem: 'npm', content: '{"dependencies":{"axios":"1.6.0"}}' },
      { path: 'web/package.json', ecosystem: 'npm', content: '{"dependencies":{"axios":"^1.6.0"}}' },
    ]);
    expect(deps).toHaveLength(1);
  });
});
