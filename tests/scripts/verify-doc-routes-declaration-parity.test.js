import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { verifyToolContractDocs } from '../../scripts/verify-doc-routes.js';

const SCRIPTS = join(process.cwd(), 'scripts');
const JS = readFileSync(join(SCRIPTS, 'verify-doc-routes.js'), 'utf8');
const DTS = readFileSync(join(SCRIPTS, 'verify-doc-routes.d.ts'), 'utf8');

function interfaceBody(name, source) {
  const re = new RegExp(`export interface ${name} \\{([\\s\\S]*?)\\n\\}`);
  const match = source.match(re);
  if (!match) throw new Error(`interface ${name} not declared in .d.ts`);
  return match[1];
}

describe('verify-doc-routes.d.ts declaration parity', () => {
  it('retains typed profile groups and semantic tool claims with exact source evidence', () => {
    const body = interfaceBody('ShippedRoleInventoriesClaimValue', DTS);
    expect(body).toContain('groups:');
    expect(body).toContain('templates:');
    expect(body).toContain('agents:');
    const result = verifyToolContractDocs({ projectRoot: process.cwd() });
    expect(result.checkedClaimKeys).toEqual(['tools.exclusive-identities', 'tools.projector-presenter-equality', 'tools.shipped-role-inventories']);
    expect(result.selectedSourcePaths).toEqual([
      'src/config/system-templates/classic-git/template.ts',
      'src/config/system-templates/classic-shared.ts',
      'src/config/system-templates/classic-typed/template.ts',
      'src/config/system-templates/classic/template.ts',
      'src/config/system-templates/lean/template.ts',
      'src/config/system-templates/newloop/template.ts',
      'src/config/system-templates/newloop2/template.ts',
      'src/config/system-templates/paad-typed/template.ts',
      'src/config/system-templates/registry.ts',
      'src/contracts/index.ts',
      'src/contracts/oversight-tool-policy.ts',
      'src/contracts/result-envelope.ts',
      'src/schemas/index.ts',
      'src/schemas/quality-operation-config.ts',
      'src/schemas/saivage-config.ts',
      'src/tools/mcp-provider.ts',
      'src/tools/quality-provider.ts',
      'src/tools/tool-invocation-outbound.ts',
      'web/src/utils/tool-presenters/presenters.ts',
    ]);
  }, 15000);
  it('RouteVerificationResult mirrors the verifyDocRoutes return shape', () => {
    const body = interfaceBody('RouteVerificationResult', DTS);
    expect(body).toContain('internalDebugRows: RouteInventoryRow[]');
    expect(body).toContain('routeInventoryRows: RouteInventoryRow[]');
    expect(body).toContain('checkedDocs: string[]');
  });

  it('VerifyDocRoutesOptions declares every option verifyDocRoutes reads', () => {
    const body = interfaceBody('VerifyDocRoutesOptions', DTS);
    expect(body).toContain('internalDebugRows?: RouteInventoryRow[]');
    expect(body).toContain('routeInventoryRows?: RouteInventoryRow[]');
  });

  it('configResult is typed by a config-result interface carrying checkedDocs', () => {
    const match = DTS.match(/configResult:\s*([A-Za-z0-9_]+)/);
    expect(match).not.toBeNull();
    const typeName = match[1];
    expect(typeName).not.toBe('GenericVerificationResult');
    expect(interfaceBody(typeName, DTS)).toContain('checkedDocs: string[]');
  });

  it('every exported function in the .js is declared in the .d.ts', () => {
    const exported = [...JS.matchAll(/^export function ([A-Za-z0-9_]+)/gm)].map((m) => m[1]);
    expect(exported.length).toBeGreaterThan(0);
    for (const name of exported) {
      expect(new RegExp(`export function ${name}\\b`).test(DTS)).toBe(true);
    }
  });

  it('declares the complete value-contract public surface and request-only UI pivot', () => {
    for (const name of [
      'VALUE_CONTRACT_MANIFEST',
      'serializeValueContractClaim',
      'verifyErrorShapeDocs',
      'verifyClosedVocabularyDocs',
      'verifySourceConstantDocs',
      'verifyToolContractDocs',
      'verifyIdentityGrammarDocs',
      'verifyCardDiffPivotDocs',
    ]) expect(DTS).toMatch(new RegExp(`export (?:const|function) ${name}\\b`));
    expect(JS).not.toMatch(/^export const VALUE_CONTRACT_CLAIMS\b/m);
    expect(DTS).not.toContain('export const VALUE_CONTRACT_CLAIMS');
    expect(interfaceBody('AgentToolVerificationOptions', DTS)).not.toContain('expectedTools');

    const aggregate = interfaceBody('DocSourceContractsResult', DTS);
    for (const field of ['errorShapeResult', 'closedVocabularyResult', 'sourceConstantResult', 'toolContractResult', 'identityGrammarResult', 'cardDiffPivotResult']) {
      expect(aggregate).toContain(`${field}: ValueContractFamilyResult`);
    }
    const uiPivot = interfaceBody('DisplayedCurrentDiffPivotClaimValue', DTS);
    expect(uiPivot).toContain('key:');
    expect(uiPivot).toContain('selection:');
    expect(uiPivot).toContain('request:');
    expect(uiPivot).toContain('currentness:');
    expect(uiPivot).toContain('reuse:');
    expect(uiPivot).not.toContain('response:');
  });

  it('removed runtime-control declarations are absent from the .d.ts', () => {
    for (const token of ['runtimeControlResult', 'verifyRuntimeControlDocs', 'RuntimeControlDocRow', 'RuntimeControlVerificationOptions']) {
      expect(DTS).not.toContain(token);
    }
  });
});
