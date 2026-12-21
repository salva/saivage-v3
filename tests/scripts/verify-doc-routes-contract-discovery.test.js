import { describe, expect, it } from '@jest/globals';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  activeOperatorDocPaths,
  discoverOperatorContractRouteSources,
  discoverOperatorContractSourceFiles,
  extractImplementedRoutes,
  formatVerificationResult,
  verifyDocSourceContracts,
} from '../../scripts/verify-doc-routes.js';

function withFixture(files, testFn) {
  const root = mkdtempSync(join(tmpdir(), 'saivage-doc-route-discovery-'));
  try {
    for (const [relativePath, content] of Object.entries(files)) {
      const fullPath = join(root, relativePath);
      mkdirSync(join(fullPath, '..'), { recursive: true });
      writeFileSync(fullPath, content);
    }
    testFn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe('verify-doc-routes operator contract discovery', () => {
  it('scans the canonical operator references and all runbook procedure owners by default', () => {
    expect(activeOperatorDocPaths(process.cwd())).toEqual([
      'docs/spec/system-specification.md',
      'docs/spec/operator-ui-needs.md',
      'docs/spec/operator-ui-contracts.md',
      'docs/architecture/system-architecture.md',
      'docs/runbook/index.md',
      'docs/runbook/deployment.md',
      'docs/runbook/runtime-control.md',
      'docs/runbook/diagnosis.md',
      'docs/runbook/mcp.md',
      'docs/runbook/evidence.md',
      'docs/runbook/state-adoption.md',
    ]);
  });

  it('discovers current operator contract route slices without a manually maintained route list', () => {
    const projectRoot = process.cwd();
    const routeSources = discoverOperatorContractRouteSources(projectRoot);

    expect(routeSources).toEqual([
      'src/contracts/operator-api-agents.ts',
      'src/contracts/operator-api-auth.ts',
      'src/contracts/operator-api-chats.ts',
      'src/contracts/operator-api-config.ts',
      'src/contracts/operator-api-events.ts',
      'src/contracts/operator-api-executions.ts',
      'src/contracts/operator-api-files-debug.ts',
      'src/contracts/operator-api-mcp.ts',
      'src/contracts/operator-api-processes.ts',
      'src/contracts/operator-api-runtime-cards.ts',
      'src/contracts/operator-api-work-gc.ts',
      'src/contracts/operator-api-workflows.ts',
    ]);
    expect(discoverOperatorContractSourceFiles(projectRoot)).toContain('src/contracts/operator-api-core.ts');
    expect(routeSources).not.toContain('src/contracts/operator-api-core.ts');
    expect(routeSources).not.toContain('src/contracts/operator-api-availability.ts');
    expect(routeSources).not.toContain('src/contracts/operator-api.ts');

    const routes = extractImplementedRoutes(projectRoot);
    expect([...routes]).toEqual(expect.arrayContaining([
      'GET /api/events',
      'GET /api/processes',
      'GET /api/config',
      'GET /api/mcp/tools',
      'GET /api/debug/doctor',
      'GET /api/debug/errors',
      'GET /api/debug/graphs',
      'POST /api/auth/ws-ticket',
      'GET /health',
      'GET /health/ready',
    ]));
    expect(routes).not.toContain('GET /api/debug/state');
    expect(routes).not.toContain('GET /api/mcp/status');
    expect(routes).not.toContain('GET /api/runtime/card-runs');
    expect(routes).not.toContain('GET /api/processes/:id');
  });

  it('classifies every /api/debug route into the internal debug inventory', () => {
    const projectRoot = process.cwd();
    const result = verifyDocSourceContracts({ projectRoot });
    const debugRoutes = result.routeResult.internalDebugRows.map((row) => row.key).sort();

    expect(debugRoutes).toEqual([
      'GET /api/debug/doctor',
      'GET /api/debug/errors',
      'GET /api/debug/graphs',
    ]);
    expect(result.routeResult.routeInventoryRows.map((row) => row.key)).not.toEqual(expect.arrayContaining(debugRoutes));
  }, 15000);

  it('reports discovered route-bearing and value-contract sources in docs verification output', () => {
    const projectRoot = process.cwd();
    const output = formatVerificationResult(verifyDocSourceContracts({ projectRoot }), projectRoot);

    expect(output).toContain('src/contracts/operator-api-events.ts');
    expect(output).toContain('src/contracts/operator-api-processes.ts');
    expect(output).toContain('src/contracts/operator-api-config.ts');
    expect(output).toContain('src/contracts/operator-api-core.ts');
    expect(output).toContain('src/contracts/operator-api-availability.ts');
    expect(output).toContain('src/config/system-templates/classic-shared.ts');
    for (const profile of ['lean', 'classic-typed', 'classic-git']) {
      expect(output).toContain(`src/config/system-templates/${profile}/template.ts`);
    }
    expect(output).toContain('src/contracts/index.ts');
    expect(output).toContain('src/contracts/oversight-tool-policy.ts');
  }, 15000);

  it('discovers future operator-api slices and ignores helper slices without route literals', () => {
    withFixture({
      'src/contracts/operator-api-z-helper.ts': 'export const helper = true;\n',
      'src/contracts/operator-api-z-test.ts': `export const zTestOperatorApiContracts = {
  test: {
    method: 'GET',
    path: '/api/z-test',
  },
} as const;
`,
      'src/contracts/not-operator-api.ts': `export const ignored = {
  method: 'GET',
  path: '/api/ignored',
} as const;
`,
    }, (projectRoot) => {
      expect(discoverOperatorContractSourceFiles(projectRoot)).toEqual([
        'src/contracts/operator-api-z-helper.ts',
        'src/contracts/operator-api-z-test.ts',
      ]);
      expect(discoverOperatorContractRouteSources(projectRoot)).toEqual(['src/contracts/operator-api-z-test.ts']);
      expect(extractImplementedRoutes(projectRoot)).toEqual(new Set(['GET /api/z-test']));
    });
  });
});
