import assert from 'node:assert/strict';
import { settleToolActionOutcome, toolSucceeded } from '../../src/contracts/index.js';
import { prepareRecordPromptContent } from '../../src/runtime/records/record-prompt-content.js';

const locator = 'record:///status.md?card=project';
if (process.argv[2] === 'warm') {
  for (const ordinary of ['token=synthetic', '{"apiKey":"ordinary"}', 'quote " \\ 😀']) {
    prepareRecordPromptContent(ordinary, locator);
    settleToolActionOutcome(toolSucceeded({ ordinary }));
  }
}

const start = performance.now();
const n = 32772;
for (const ordinary of [
  'e'.repeat(n),
  'a0_-'.repeat(n / 4),
  ' '.repeat(n) + 'e',
  '\\'.repeat(n),
  `apiKey=ordinary ${'😀'.repeat(n)} token=ordinary`,
]) {
  const raw = { ordinary };
  const settled = settleToolActionOutcome(toolSucceeded(raw));
  assert.deepEqual(settled.providerResult, { success: true, data: raw });
  assert.equal(settled.settledResultBytes, `{"data":${JSON.stringify(raw)},"success":true}`);

  const display = Buffer.from(JSON.stringify(ordinary));
  const excerpt: string = JSON.parse(prepareRecordPromptContent(ordinary, locator));
  const [head, notice, tail] = excerpt.split('\n\n');
  assert.ok(head && tail && notice);
  assert.ok(display.subarray(0, Buffer.byteLength(head)).equals(Buffer.from(head)));
  assert.ok(display.subarray(-Buffer.byteLength(tail)).equals(Buffer.from(tail)));
  assert.ok(notice.includes(`Middle omitted: ${display.length - Buffer.byteLength(head) - Buffer.byteLength(tail)} UTF-8 display bytes.`));
  assert.ok(notice.includes(locator));
}
const exact = `token=ordinary ${'e'.repeat(32768 - 'token=ordinary '.length)}`;
assert.equal(prepareRecordPromptContent(exact, locator), JSON.stringify(exact));
const elapsedMs = performance.now() - start;
assert.ok(elapsedMs < 5000, `Finite actual-owner group took ${elapsedMs} ms`);
console.log(JSON.stringify({ condition: process.argv[2], elapsedMs }));
