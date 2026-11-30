import { describe, expect, it } from '@jest/globals';
import { prepareRecordPromptContent } from '../../../src/runtime/records/record-prompt-content.js';
import { canonicalJson } from '../../../src/schemas/index.js';

const url = 'record:///status.md?card=card-a';
const bytes = (text: string) => Buffer.byteLength(text, 'utf8');

describe('recordContent JSON-value preparation', () => {
  it.each([null, '', 'a'.repeat(32767), 'a'.repeat(32768), '"'.repeat(32768), '😀'.repeat(8192)])(
    'preserves small/null substitutions byte for byte (%#)',
    (body) => {
      expect(prepareRecordPromptContent(body, url)).toBe(canonicalJson(body));
    },
  );

  it.each([
    'a'.repeat(32769),
    '😀é中\r\n'.repeat(6000),
    '"\\\n'.repeat(12000),
    `${'a'.repeat(8190)}\n${'b'.repeat(40000)}\\"END`,
  ])(
    'cuts the complete encoded display at scalar boundaries and freshly frames it (%#)',
    (body) => {
      const display = JSON.stringify(body);
      const substitution = prepareRecordPromptContent(body, url);
      const preview = JSON.parse(substitution) as string;
      expect(substitution).toBe(canonicalJson(preview));
      const [head, notice, tail] = preview.split('\n\n');
      expect(bytes(head!)).toBeLessThanOrEqual(8192);
      expect(bytes(tail!)).toBeLessThanOrEqual(8192);
      expect(display.startsWith(head!)).toBe(true);
      expect(display.endsWith(tail!)).toBe(true);
      expect(head! + tail!).not.toContain('\ufffd');
      const omitted = bytes(display) - bytes(head!) - bytes(tail!);
      expect(notice).toContain(`Middle omitted: ${omitted} UTF-8 display bytes.`);
      expect(notice).toContain(url);
      expect(notice).toContain(`Read ${url} for the latest effective record; that versionless address may return a different selection.`);
      expect(bytes(substitution)).toBeGreaterThan(bytes(preview));
    },
  );

  it('retains the longest scalar-safe ends, not replacement characters or partial UTF-8', () => {
    const body = '😀'.repeat(10000);
    const preview = JSON.parse(prepareRecordPromptContent(body, url)) as string;
    const [head, , tail] = preview.split('\n\n');
    expect(head).toBe(`"${'😀'.repeat(2047)}`);
    expect(tail).toBe(`${'😀'.repeat(2047)}"`);
    expect(bytes(head!) + bytes('😀')).toBeGreaterThan(8192);
    expect(bytes(tail!) + bytes('😀')).toBeGreaterThan(8192);
  });

  it('allows a cut inside an opaque display escape while final substitution remains one complete JSON string', () => {
    const body = `${'a'.repeat(8190)}\n${'b'.repeat(40000)}`;
    const substitution = prepareRecordPromptContent(body, url);
    const preview = JSON.parse(substitution) as string;
    expect(preview.split('\n\n')[0]!.endsWith('\\')).toBe(true);
    expect(substitution).toBe(canonicalJson(preview));
    expect(JSON.parse(`{"payload": ${substitution}}`).payload).toBe(preview);
  });

  it('keeps ordinary assignment-shaped text crossing each display cut', () => {
    const body = `api_key="${'x'.repeat(40000)}"\ntoken=example-tail`;
    const preview = JSON.parse(prepareRecordPromptContent(body, url)) as string;
    const [head, notice, tail] = preview.split('\n\n');
    expect(head).toBe(`"api_key=\\"${'x'.repeat(8181)}`);
    expect(tail).toBe(`${'x'.repeat(8169)}\\"\\ntoken=example-tail"`);
    expect(notice).toContain('Middle omitted: 23650 UTF-8 display bytes.');
  });

  it('retains opaque lone-surrogate spellings across display cuts without normalizing them', () => {
    const substitution = prepareRecordPromptContent('\udabc'.repeat(32769), url);
    const preview = JSON.parse(substitution) as string;
    const [head, notice, tail] = preview.split('\n\n');
    expect(head).toBe('"' + String.raw`\udabc`.repeat(1365) + '\\');
    expect(tail).toBe('c' + String.raw`\udabc`.repeat(1365) + '"');
    expect(notice).toContain('Middle omitted: 180232 UTF-8 display bytes.');
    expect(JSON.parse(`{"payload": ${substitution}}`).payload).toBe(preview);
  });
});
