import { expect } from '@jest/globals';
import type { ToolDefinition } from '../../src/contracts/index.js';

export function expectWorkspaceOffer(
  scope: 'card' | 'global',
  { name, description, parameters }: ToolDefinition['function'],
) {
  expect(description).toContain('tmp:///<cardId>/<path>');
  expect(description).toContain('displays are not reusable paths');
  expect(description).toContain('original tmp URL');
  expect(description).toContain('independently known exact child segments');
  expect(description).toContain('resolved identity');
  expect(description).toContain('JsonSlice {content_hex,utf8_bytes,offset_bytes,next_offset_bytes,total_bytes}');
  expect(description).toContain('join bytes per item in offset order');
  expect(description).toContain('Restart on change');
  expect(parameters).toMatchObject({
    properties: { response_bytes: { description: expect.stringContaining('minimum 512, maximum 32768') } },
  });
  if (scope === 'global') {
    expect(description).toContain('No cardwork:/// access');
    expect(description).not.toContain('cardwork:///<cardId>/');
  } else {
    expect(description).toContain('cardwork:///<cardId>/repos');
    expect(description).toContain('No symlinks in any component');
  }
  if (name === 'read') {
    expect(description).toContain('TextSlice');
    expect(description).toContain('byte_offset:next_offset_bytes');
    expect(description).toContain('kind:"collection"');
    expect(description).toContain('inclusive 1-based positive safe integers');
    expect(description).toContain('end_line >= start_line');
    expect(description).toContain('absolute line numbers');
    expect(description).toContain('lines.next unchanged into position.page');
    expect(description).toContain('same input path and endpoints');
    expect(description).toContain('refuse raw reads through aliases');
  } else {
    expect(description).toContain('matches.next unchanged into position');
    expect(description).not.toContain('kind:"collection"');
    expect(description).toContain('.saivage-search-ignore');
    expect(description).toContain(name === 'grep' ? 'content_truncated' : 'relative to directory');
    expect(parameters).toMatchObject({
      properties: {
        max_results: { description: expect.stringContaining('maximum 1000, default 200') },
        position: { properties: {
          item_index: { description: expect.stringContaining('Zero-based') },
          item_byte_offset: { description: expect.stringContaining('outbound-projected canonical JSON') },
        } },
      },
    });
  }
}

export function searchOffers(
  scope: 'card' | 'global',
  tools: readonly ToolDefinition[],
  messages: readonly { content: string }[],
) {
  const trio = tools.filter(tool => ['read', 'glob', 'grep'].includes(tool.function.name));
  expect(trio.map(tool => tool.function.name).sort()).toEqual(['glob', 'grep', 'read']);
  for (const { function: offer } of trio) {
    expectWorkspaceOffer(scope, offer);
    expect(offer.description).toContain('Direct objects:');
    const manual = offer.description.split(' Direct objects:')[0]!;
    expect(messages.some(message => message.content.includes(manual))).toBe(false);
  }
  return trio;
}
