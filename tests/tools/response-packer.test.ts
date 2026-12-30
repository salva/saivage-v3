import { describe, expect, it } from '@jest/globals';
import { canonicalValueSha256 } from '../../src/schemas/index.js';

import { canonicalJson } from '../../src/schemas/index.js';
import {
  boundedToolError,
  DiscoveryBudgetTooSmallError,
  DiscoveryCollectionPositionError,
  DISCOVERY_RESPONSE_MAX_BYTES,
  DISCOVERY_RESPONSE_MIN_BYTES,
  packCollectionData,
  packTextSliceData,
  utf8ByteLength,
  utf8SafePreview,
} from '../../src/tools/response-packer.js';
import { utf8SafeSlice } from '../../src/utils/index.js';
import { settledSuccessBytes } from '../../src/contracts/index.js';

const envelope = (data: unknown): number => Buffer.byteLength(settledSuccessBytes(data));

describe('response packer primitives', () => {
  it('whole-item mode keeps exact settled pages, refuses byte offsets and never slices an unfit item', () => {
    const values = [{ id: 'a', preview: 'é'.repeat(80) }, { id: 'b', preview: '🚀'.repeat(40) }];
    const input = { cap: 400, total: 2, position: { item_index: 0, item_byte_offset: 0 }, wholeItems: true, item: (index: number) => values[index], render: (page: unknown) => ({ diagnostics: page }) };
    const first = packCollectionData(input);
    expect(first.page.items).toEqual([values[0]]);
    expect(first.page.next).toEqual({ item_index: 1, item_byte_offset: 0 });
    expect(Buffer.byteLength(settledSuccessBytes(first.data))).toBeLessThanOrEqual(input.cap);
    const second = packCollectionData({ ...input, position: first.page.next! });
    expect(second.page.items).toEqual([values[1]]);
    expect(second.page.next).toBeNull();
    expect(() => packCollectionData({ ...input, position: { item_index: 0, item_byte_offset: 1 } })).toThrow(DiscoveryCollectionPositionError);
    expect(() => packCollectionData({ ...input, position: { item_index: 2, item_byte_offset: 1 } })).toThrow(DiscoveryCollectionPositionError);
    expect(() => packCollectionData({ ...input, cap: 180 })).toThrow(DiscoveryBudgetTooSmallError);
    expect(packCollectionData({ ...input, total: 0 }).page).toMatchObject({ returned: 0, items: [], next: null });
    // Existing callers still get lossless JSON slicing at the same small budget.
    expect(packCollectionData({ ...input, wholeItems: false, cap: 512, item: () => ({ id: 'oversized', preview: 'é'.repeat(1000) }) }).page.items[0]).toHaveProperty('content_hex');
  });
  it('slices text on UTF-8 boundaries and never splits a code point', () => {
    const text = 'héllo wörld 🚀 éè';
    for (let max = 1; max <= utf8ByteLength(text); max += 1) {
      const cut = utf8SafeSlice(text, 0, max);
      expect(Buffer.byteLength(cut.content, 'utf8')).toBe(cut.bytes);
      expect(text.startsWith(cut.content)).toBe(true);
    }
    expect(utf8SafeSlice(text, 3, 100).bytes).toBe(utf8ByteLength(text) - 3);
    expect(() => utf8SafeSlice(text, utf8ByteLength(text) + 1, 1)).toThrow(/outside the observed byte range/u);
  });

  it('bounds failure error text byte-safely', () => {
    const long = `x`.repeat(5000);
    expect(Buffer.byteLength(boundedToolError(long), 'utf8')).toBeLessThanOrEqual(512);
    expect(boundedToolError('short')).toBe('short');
  });

  it('packs the maximal scalar-safe slice within the exact settled envelope cap', () => {
    const head = '\uFEFF token=ordinary-example sk-[REDAC';
    const text = `${head}🚀"after`;
    const render = (candidate: unknown) => ({ total_bytes: utf8ByteLength(text), content: candidate });
    const bytes = utf8ByteLength(head);
    const expected = { content: head, utf8_bytes: bytes, offset_bytes: 0, next_offset_bytes: bytes };
    const grown = { ...expected, content: `${head}🚀`, utf8_bytes: bytes + 4, next_offset_bytes: bytes + 4 };
    const grownCap = envelope(render(grown));
    const packed = packTextSliceData({ text, byteOffset: 0, cap: grownCap - 1, render });
    expect(packed.slice).toEqual(expected);
    expect(utf8ByteLength(settledSuccessBytes(packed.data))).toBe(envelope(render(expected)));
    expect(packTextSliceData({ text, byteOffset: 0, cap: grownCap, render }).slice).toEqual(grown);
    expect(packTextSliceData({ text, byteOffset: bytes, cap: DISCOVERY_RESPONSE_MIN_BYTES, render }).slice)
      .toEqual({ content: '🚀"after', utf8_bytes: 10, offset_bytes: bytes, next_offset_bytes: bytes + 10 });
  });

  it('rejects a cap that cannot hold the fixed text envelope', () => {
    expect(() => packTextSliceData({ text: 'abc', byteOffset: 0, cap: 60, render: (candidate) => ({ prefix: 'x'.repeat(80), content: candidate }) })).toThrow(DiscoveryBudgetTooSmallError);
  });

  it.each(['a', '🚀', '"', '\n'])('requires room for the first remaining scalar %j at its exact settled cost', (first) => {
    const render = (content: unknown) => ({ content });
    const input = { text: `x${first}z`, byteOffset: 1, render };
    const empty = { content: '', utf8_bytes: 0, offset_bytes: 1, next_offset_bytes: 1 };
    const bytes = Buffer.byteLength(first);
    const expected = { content: first, utf8_bytes: bytes, offset_bytes: 1, next_offset_bytes: 1 + bytes };
    const cap = envelope(render(expected));
    expect(packTextSliceData({ ...input, cap }).slice).toEqual(expected);
    expect(() => packTextSliceData({ ...input, cap: cap - 1 })).toThrow(DiscoveryBudgetTooSmallError);
    expect(() => packTextSliceData({ ...input, cap: envelope(render(empty)) })).toThrow(DiscoveryBudgetTooSmallError);
  });

  it.each(['é', '€', '🚀'])('rejects every continuation byte inside %s but accepts adjacent boundaries', (scalar) => {
    const pack = (byteOffset: number) => packTextSliceData({
      text: `x${scalar}z`, byteOffset, cap: 512, render: (content) => ({ content }),
    });
    const end = 1 + Buffer.byteLength(scalar);
    expect(pack(1).slice.content).toBe(`${scalar}z`);
    expect(pack(end).slice.content).toBe('z');
    for (let offset = 2; offset < end; offset += 1)
      expect(() => pack(offset)).toThrow(/UTF-8 boundary/u);
  });

  it.each([['', 0], ['aé', 3], ['aé', 99]] as const)('measures clamped terminal text %j at %i', (text, byteOffset) => {
    const render = (content: unknown) => ({ content });
    const end = Buffer.byteLength(text);
    const expected = { content: '', utf8_bytes: 0, offset_bytes: end, next_offset_bytes: end };
    const cap = envelope(render(expected));
    expect(packTextSliceData({ text, byteOffset, cap, render }).slice).toEqual(expected);
    expect(() => packTextSliceData({ text, byteOffset, cap: cap - 1, render })).toThrow(DiscoveryBudgetTooSmallError);
  });

  it('packs whole collection items greedily until the cap stops the page', () => {
    const items = Array.from({ length: 500 }, (_, index) => ({ id: `card-${index}`, title: `Ünïcödé title ${index}` }));
    const { page, data } = packCollectionData({
      cap: 2048,
      total: items.length,
      position: { item_index: 0, item_byte_offset: 0 },
      item: (index) => items[index]!,
      render: (candidate) => ({ observation: 'fixed', cards: candidate }),
    });
    expect(envelope(data)).toBeLessThanOrEqual(2048);
    expect(page.position).toEqual({ item_index: 0, item_byte_offset: 0 });
    expect(page.returned).toBeGreaterThan(0);
    expect(page.returned).toBeLessThan(items.length);
    expect(page.next).toEqual({ item_index: page.returned, item_byte_offset: 0 });
    expect(page.items[0]).toEqual(items[0]);

    const next = packCollectionData({
      cap: 2048,
      total: items.length,
      position: page.next!,
      item: (index) => items[index]!,
      render: (candidate) => ({ observation: 'fixed', cards: candidate }),
    });
    expect(next.page.position).toEqual(page.next);
    expect(next.page.items[0]).toEqual(items[page.returned]);
  });

  it('slices an oversized single item and resumes the same item at its byte offset', () => {
    const huge = { id: 'card-huge', change: 'ß'.repeat(5000) };
    const { page, data } = packCollectionData({
      cap: 700,
      total: 1,
      position: { item_index: 0, item_byte_offset: 0 },
      item: () => huge,
      render: (candidate) => ({ versions: candidate }),
    });
    expect(envelope(data)).toBeLessThanOrEqual(700);
    expect(page.items).toHaveLength(1);
    const slice = page.items[0] as { content_hex: string; utf8_bytes: number; offset_bytes: number; next_offset_bytes: number; total_bytes: number };
    expect(slice.offset_bytes).toBe(0);
    expect(slice.total_bytes).toBe(utf8ByteLength(canonicalJson(huge)));
    expect(slice.next_offset_bytes).toBeGreaterThan(0);
    expect(slice.content_hex).toMatch(/^(?:[0-9a-f]{2})+$/u);
    expect(Buffer.from(slice.content_hex, 'hex')).toHaveLength(slice.utf8_bytes);
    expect(page.next).toEqual({ item_index: 0, item_byte_offset: slice.next_offset_bytes });

    let offset = slice.next_offset_bytes;
    const chunks = [Buffer.from(slice.content_hex, 'hex')];
    while (offset < slice.total_bytes) {
      const resume = packCollectionData({
        cap: 700,
        total: 1,
        position: { item_index: 0, item_byte_offset: offset },
        item: () => huge,
        render: (candidate) => ({ versions: candidate }),
      });
      const resumeSlice = resume.page.items[0] as { content_hex: string; utf8_bytes: number; offset_bytes: number; next_offset_bytes: number; total_bytes: number };
      expect(resumeSlice.offset_bytes).toBe(offset);
      expect(Buffer.from(resumeSlice.content_hex, 'hex')).toHaveLength(resumeSlice.utf8_bytes);
      chunks.push(Buffer.from(resumeSlice.content_hex, 'hex'));
      offset = resumeSlice.next_offset_bytes;
    }
    expect(Buffer.concat(chunks).toString('utf8')).toBe(canonicalJson(huge));
  });

  it('does not render oversized whole or hex trials for a large numbered item, even on resume', () => {
    const value = { line: 42, text: 'é🚀'.repeat(12_000) };
    const bytes = Buffer.from(canonicalJson(value));
    expect(bytes.length).toBeGreaterThanOrEqual(64 * 1024);
    const cap = 512;
    let position = { item_index: 0, item_byte_offset: 0 };
    for (let call = 0; call < 2; call += 1) {
      let renderedSlices = 0;
      const packed = packCollectionData({
        cap, total: 1, position, item: () => value,
        render: (page) => {
          for (const candidate of page.items) {
            expect(candidate).toHaveProperty('content_hex');
            const slice = candidate as { content_hex: string; offset_bytes: number; next_offset_bytes: number };
            expect(slice.offset_bytes).toBe(position.item_byte_offset);
            expect(slice.next_offset_bytes).toBeLessThan(bytes.length);
            expect(slice.content_hex.length).toBe(2 * (slice.next_offset_bytes - slice.offset_bytes));
            expect(slice.content_hex.length).toBeLessThanOrEqual(cap);
            renderedSlices += 1;
          }
          return { lines: page };
        },
      });
      expect(renderedSlices).toBeGreaterThan(0);
      expect(Buffer.byteLength(settledSuccessBytes(packed.data))).toBeLessThanOrEqual(cap);
      const next = packed.page.next!;
      expect(next.item_index).toBe(0);
      expect(next.item_byte_offset).toBeGreaterThan(position.item_byte_offset);
      expect(bytes[next.item_byte_offset]! & 0xc0).not.toBe(0x80);
      expect(bytes.length - next.item_byte_offset).toBeGreaterThan(cap);
      position = next;
    }
  });

  it('fits a final resumed fragment at its exact terminal budget, but not one byte less', () => {
    const value = { line: 2, text: 'α🚀'.repeat(150) };
    const bytes = Buffer.from(canonicalJson(value));
    const offset = bytes.length - 302; // Last 50 complete α🚀 pairs and JSON closing bytes.
    const position = { item_index: 0, item_byte_offset: offset };
    const tail = {
      total: 1, position, returned: 1, next: null,
      items: [{
        content_hex: bytes.subarray(offset).toString('hex'),
        utf8_bytes: 302, offset_bytes: offset, next_offset_bytes: bytes.length, total_bytes: bytes.length,
      }],
    };
    const render = (lines: unknown) => ({ lines });
    const cap = Buffer.byteLength(settledSuccessBytes(render(tail)));
    const input = { total: 1, position, item: () => value, render };
    expect(packCollectionData({ ...input, cap }).page).toEqual(tail);
    const shorter = packCollectionData({ ...input, cap: cap - 1 });
    expect(shorter.page.next?.item_byte_offset).toBeLessThan(bytes.length);
    expect(shorter.page.next?.item_byte_offset).toBeGreaterThan(offset);
    expect(Buffer.byteLength(settledSuccessBytes(shorter.data))).toBeLessThan(cap);
  });

  it('hex-slices the exact item across changing budgets without changing ordinary values or keys', () => {
    const item = {
      benign: `ask-secret-tail art_secret_tail atok_secret_tail aghu_secret_tail ${'🚀 quoted " text \\ '.repeat(3000)}`,
      api_key: 'ordinary-example',
      assignment: 'token=ordinary-example',
    };
    const expected = canonicalJson(item);
    let position = { item_index: 0, item_byte_offset: 0 };
    const chunks: Buffer[] = [];
    const caps = [DISCOVERY_RESPONSE_MIN_BYTES, 777, 1024, DISCOVERY_RESPONSE_MAX_BYTES];
    let pageNumber = 0;
    for (;;) {
      const cap = caps[pageNumber % caps.length]!;
      const packed = packCollectionData({
        cap,
        total: 1,
        position,
        item: () => item,
        render: (candidate) => ({ cards: candidate }),
      });
      expect(Buffer.byteLength(settledSuccessBytes(packed.data), 'utf8')).toBeLessThanOrEqual(cap);
      const slice = packed.page.items[0] as { content_hex: string; utf8_bytes: number; offset_bytes: number; next_offset_bytes: number; total_bytes: number };
      expect(slice.content_hex).toMatch(/^(?:[0-9a-f]{2})+$/u);
      const decoded = Buffer.from(slice.content_hex, 'hex');
      expect(decoded).toHaveLength(slice.utf8_bytes);
      expect(slice.next_offset_bytes - slice.offset_bytes).toBe(slice.utf8_bytes);
      expect(slice.total_bytes).toBe(Buffer.byteLength(expected, 'utf8'));
      expect(decoded).toEqual(Buffer.from(expected, 'utf8').subarray(slice.offset_bytes, slice.next_offset_bytes));
      chunks.push(decoded);
      if (packed.page.next === null) break;
      expect(packed.page.next.item_byte_offset).toBeGreaterThan(position.item_byte_offset);
      position = packed.page.next;
      pageNumber += 1;
    }
    expect(Buffer.concat(chunks).toString('utf8')).toBe(expected);
  });

  it('chooses the maximal proper UTF-8 collection prefix at an exact settled cap', () => {
    const head = `${'prefix'.repeat(60)} sk-[REDAC`;
    const item = { value: `${head}🚀${'suffix'.repeat(1_000)}` };
    const bytes = Buffer.from(canonicalJson(item));
    const prefixEnd = bytes.indexOf(Buffer.from('🚀'));
    const position = { item_index: 0, item_byte_offset: 0 };
    const render = (page: unknown) => ({ matches: page });
    const pageAt = (end: number) => ({
      total: 1, position, returned: 1, next: { item_index: 0, item_byte_offset: end },
      items: [{
        content_hex: bytes.subarray(0, end).toString('hex'),
        utf8_bytes: end, offset_bytes: 0, next_offset_bytes: end, total_bytes: bytes.length,
      }],
    });
    const expected = pageAt(prefixEnd);
    const grown = pageAt(prefixEnd + 4);
    const cap = envelope(render(grown)) - 1;
    const input = { total: 1, position, item: () => item, render };
    const packed = packCollectionData({ ...input, cap });
    expect(packed.page).toEqual(expected);
    expect(utf8ByteLength(settledSuccessBytes(packed.data))).toBe(envelope(render(expected)));
    expect(packCollectionData({ ...input, cap: cap + 1 }).page).toEqual(grown);
  });

  it('uses a global maxItems window and returns its next global position', () => {
    const items = ['zero', 'one', 'two', 'three'];
    const requested: number[] = [];
    const { page } = packCollectionData({
      cap: DISCOVERY_RESPONSE_MAX_BYTES,
      total: items.length,
      position: { item_index: 1, item_byte_offset: 0 },
      maxItems: 2,
      item: (index) => { requested.push(index); return items[index]!; },
      render: (candidate) => ({ matches: candidate }),
    });
    expect(requested).toEqual([1, 2]);
    expect(page.items).toEqual(['one', 'two']);
    expect(page.returned).toBe(2);
    expect(page.next).toEqual({ item_index: 3, item_byte_offset: 0 });
  });

  it('advances a completed resumed slice to later items in the same page', () => {
    const items = [{ value: '🚀'.repeat(600) }, { value: 'after' }];
    const first = packCollectionData({
      cap: 600,
      total: items.length,
      position: { item_index: 0, item_byte_offset: 0 },
      maxItems: 2,
      item: (index) => items[index]!,
      render: (candidate) => ({ matches: candidate }),
    });
    expect(first.page.next?.item_index).toBe(0);
    const resumed = packCollectionData({
      cap: DISCOVERY_RESPONSE_MAX_BYTES,
      total: items.length,
      position: first.page.next!,
      maxItems: 2,
      item: (index) => items[index]!,
      render: (candidate) => ({ matches: candidate }),
    });
    const completedSlice = resumed.page.items[0] as { next_offset_bytes: number; total_bytes: number };
    expect(completedSlice.next_offset_bytes).toBe(completedSlice.total_bytes);
    expect(resumed.page.items[1]).toEqual(items[1]);
    expect(resumed.page.next).toBeNull();
  });

  it('uses actual continuation overhead when a first whole item fits only as a terminal page', () => {
    const items = [{ value: 'a'.repeat(280) }, { value: 'later' }];
    const terminalPage = { total: 2, position: { item_index: 0, item_byte_offset: 0 }, returned: 1, next: null, items: [items[0]] };
    const cap = Buffer.byteLength(settledSuccessBytes({ matches: terminalPage }), 'utf8');
    expect(Buffer.byteLength(settledSuccessBytes({ matches: { ...terminalPage, next: { item_index: 1, item_byte_offset: 0 } } }), 'utf8')).toBeGreaterThan(cap);
    const packed = packCollectionData({ cap, total: 2, position: { item_index: 0, item_byte_offset: 0 }, item: (index) => items[index]!, render: (page) => ({ matches: page }) });
    expect(Buffer.byteLength(settledSuccessBytes(packed.data), 'utf8')).toBeLessThanOrEqual(cap);
    expect(packed.page.items[0]).toEqual(expect.objectContaining({ content_hex: expect.any(String), offset_bytes: 0 }));
    expect(packed.page.next).toMatchObject({ item_index: 0, item_byte_offset: expect.any(Number) });
    expect(packed.page.next!.item_byte_offset).toBeGreaterThan(0);
  });

  it('rejects collection positions that are not strict consumed-item UTF-8 boundaries', () => {
    const item = { value: 'a🚀b' };
    const bytes = Buffer.from(canonicalJson(item), 'utf8');
    const astralStart = bytes.indexOf(Buffer.from('🚀', 'utf8'));
    const packAt = (item_index: number, item_byte_offset: number) => packCollectionData({
      cap: 2048,
      total: 1,
      position: { item_index, item_byte_offset },
      item: () => item,
      render: (candidate) => ({ cards: candidate }),
    });

    expect(() => packAt(0, astralStart + 1)).toThrow(DiscoveryCollectionPositionError);
    expect(() => packAt(0, bytes.length)).toThrow(DiscoveryCollectionPositionError);
    expect(() => packAt(0, bytes.length + 1)).toThrow(DiscoveryCollectionPositionError);
    expect(() => packAt(1, 1)).toThrow(DiscoveryCollectionPositionError);
    expect(() => packCollectionData({ cap: 2048, total: 0, position: { item_index: 0, item_byte_offset: 1 }, item: () => item, render: (candidate) => ({ cards: candidate }) })).toThrow(DiscoveryCollectionPositionError);

    expect(packAt(0, astralStart).page.items).toHaveLength(1);
    expect(packAt(0, astralStart + Buffer.byteLength('🚀', 'utf8')).page.items).toHaveLength(1);
    expect(packAt(1, 0).page).toEqual({ total: 1, position: { item_index: 1, item_byte_offset: 0 }, returned: 0, next: null, items: [] });
  });

  it('rejects a collection cap that cannot emit one progress unit', () => {
    expect(() => packCollectionData({
      cap: 80,
      total: 1,
      position: { item_index: 0, item_byte_offset: 0 },
      item: () => ({ id: 'card-a' }),
      render: (candidate) => ({ prefix: 'x'.repeat(90), cards: candidate }),
    })).toThrow(DiscoveryBudgetTooSmallError);
  });

  it('observes a shrunk collection as an empty terminal page', () => {
    const { page, data } = packCollectionData({
      cap: DISCOVERY_RESPONSE_MIN_BYTES,
      total: 0,
      position: { item_index: 5, item_byte_offset: 0 },
      item: () => ({ id: 'gone' }),
      render: (candidate) => ({ cards: candidate }),
    });
    expect(page).toEqual({ total: 0, position: { item_index: 5, item_byte_offset: 0 }, returned: 0, next: null, items: [] });
    expect(envelope(data)).toBeLessThanOrEqual(DISCOVERY_RESPONSE_MIN_BYTES);
  });

  it('measures terminal empty collection envelopes and fails when their fixed data cannot fit', () => {
    expect(() => packCollectionData({
      cap: 100,
      total: 0,
      position: { item_index: 7, item_byte_offset: 0 },
      item: () => 'unused',
      render: (candidate) => ({ fixed: 'x'.repeat(200), cards: candidate }),
    })).toThrow(DiscoveryBudgetTooSmallError);
  });

  it('exposes the exact discovery byte constants and deterministic observation hashing', () => {
    expect(DISCOVERY_RESPONSE_MAX_BYTES).toBe(32768);
    expect(DISCOVERY_RESPONSE_MIN_BYTES).toBe(512);
    expect(canonicalValueSha256({ b: 1, a: 2 })).toBe(canonicalValueSha256({ a: 2, b: 1 }));
    expect(canonicalValueSha256({ a: 1 })).not.toBe(canonicalValueSha256({ a: 2 }));
    expect(Buffer.byteLength(settledSuccessBytes({ x: 1 }), 'utf8')).toBe(envelope({ x: 1 }));
    expect(utf8SafePreview('tïtle'.repeat(200), 8)).toBe('tïtlet');
    expect(Buffer.byteLength(utf8SafePreview('tïtle'.repeat(200), 8), 'utf8')).toBeLessThanOrEqual(8);
  });
});
