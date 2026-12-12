import { describe, it, expect } from '@jest/globals';
import { BUILT_IN_PROVIDER_CAPABILITIES } from '../../src/agents/provider-capabilities.js';
import { capabilityRequestForTools } from '../../src/contracts/index.js';
import { type EffectiveProviderCapabilities } from '../../src/contracts/index.js';
import { providerCapabilitySchema } from '../../src/schemas/saivage-config.js';

describe('provider capability axes', () => {
  it('keeps the capability vocabulary independent from route effort', () => {
    for (const effort of ['minimal', 'low', 'medium', 'high'])
      expect(providerCapabilitySchema.safeParse({ responsesReasoning: { effort } }).success).toBe(true);
    for (const effort of ['xhigh', 'max', 'none', null])
      expect(providerCapabilitySchema.safeParse({ responsesReasoning: { effort } }).success).toBe(false);
  });
  it('built-in providers expose only the current capability axes', () => {
    const removedKeys = new Set(['toolCalls', 'toolChoice', 'responseShape', 'envelopeMode', 'responseFormat', 'streaming']);
    for (const [providerId, capsRaw] of Object.entries(BUILT_IN_PROVIDER_CAPABILITIES)) {
      const caps = capsRaw as EffectiveProviderCapabilities;
      const keys = Object.keys(caps);
      for (const key of keys) {
        expect(removedKeys.has(key)).toBe(false);
      }
      expect(caps).toHaveProperty('toolsMode');
      expect(caps).toHaveProperty('exclusiveToolChoiceSupport');
      expect(['native', 'unsupported']).toContain(caps.toolsMode);
      expect(['native', 'parallel_off', 'unsupported']).toContain(caps.exclusiveToolChoiceSupport);
      // sanity: providerId is non-empty
      expect(providerId.length).toBeGreaterThan(0);
    }
  });

  it('builtins have correct toolsMode and exclusiveToolChoiceSupport', () => {
    expect(BUILT_IN_PROVIDER_CAPABILITIES['github-copilot']).toMatchObject({
      toolsMode: 'native',
      exclusiveToolChoiceSupport: 'native',
    });
    expect(BUILT_IN_PROVIDER_CAPABILITIES['openai-codex']).toMatchObject({
      toolsMode: 'native',
      exclusiveToolChoiceSupport: 'parallel_off',
    });
    expect(BUILT_IN_PROVIDER_CAPABILITIES['opencode']).toMatchObject({
      toolsMode: 'native',
      exclusiveToolChoiceSupport: 'native',
    });
    expect(BUILT_IN_PROVIDER_CAPABILITIES['opencode-go']).toMatchObject({
      toolsMode: 'native',
      exclusiveToolChoiceSupport: 'native',
    });
    expect(BUILT_IN_PROVIDER_CAPABILITIES['nvidia-nim']).toMatchObject({
      toolsMode: 'native',
      exclusiveToolChoiceSupport: 'native',
    });
  });

  it('capabilityRequestForTools derives tool and image requirements', () => {
    expect(capabilityRequestForTools([])).toEqual({
      requiresTools: false,
      requiresImages: false,
      requiresExclusiveToolChoice: true,
    });
    expect(capabilityRequestForTools([
      { type: 'function', function: { name: 'f', description: 'd', parameters: {} } },
    ])).toEqual({
      requiresTools: true,
      requiresImages: false,
      requiresExclusiveToolChoice: true,
    });
  });

  it('rejects streaming as an unknown source capability', () => {
    expect(providerCapabilitySchema.safeParse({ streaming: false }).success).toBe(false);
  });
});
