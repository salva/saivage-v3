import { expect, it } from '@jest/globals';
import { interpretRuffResult } from '../../src/quality/ruff-analysis.js';

const file = '/fixture/defect.py';
const finding = { cell: null, code: 'F821', end_location: { row: 1, column: 19 }, filename: file,
  fix: null, location: { row: 1, column: 7 }, message: 'Undefined name `missing_name`',
  name: 'undefined-name', noqa_row: 1, severity: 'error', url: 'https://docs.astral.sh/ruff/rules/undefined-name' };
const analyzed = { file, status: 'analyzed', detail: null };
const failed = { file, status: 'parse-or-execution-failed', detail: null };
const ignored = { file: '/fixture/clean.py', status: 'ignored', detail: null };
const syntax = { ...finding, code: 'invalid-syntax' };

it('preserves the qualified native severity/range and requires nonempty coverage for success', () => {
  expect(interpretRuffResult(1, JSON.stringify([finding]), [file], [file]))
    .toMatchObject({ disposition: 'findings', findings: [finding], coverage: [analyzed] });
  expect(interpretRuffResult(0, '[]', [file], [file]))
    .toMatchObject({ disposition: 'clean', coverage: [analyzed] });
  expect(interpretRuffResult(0, '[]', [], [ignored.file]))
    .toMatchObject({ disposition: 'analysis_failed', coverage: [ignored] });
  expect(interpretRuffResult(0, '[]', [], []))
    .toMatchObject({ disposition: 'analysis_failed', coverage: [] });
  expect(interpretRuffResult(1, JSON.stringify([syntax]), [file], [file]))
    .toMatchObject({ disposition: 'analysis_failed', coverage: [failed], findings: [syntax] });
});

it.each([
  { exit: 0, stdout: '[]', row: analyzed, findings: [] },
  { exit: 1, stdout: JSON.stringify([finding]), row: analyzed, findings: [finding] },
  { exit: 2, stdout: 'bad config, not JSON', row: failed, findings: [] },
  { exit: 1, stdout: JSON.stringify([syntax]), row: failed, findings: [syntax] },
  { exit: 1, stdout: '[]', row: failed, findings: [] },
])('keeps mixed scope incomplete and reports checked files as $row.status (exit $exit, case $#)',
  ({ exit, stdout, row, findings }) => {
    expect(interpretRuffResult(exit, stdout, [file], [ignored.file, file])).toEqual({
      disposition: 'analysis_failed', coverage: [ignored, row], findings, diagnostic: expect.any(String),
    });
  });

it('rejects contradictory, foreign and malformed diagnostic evidence', () => {
  expect(() => interpretRuffResult(0, JSON.stringify([finding]), [file], [file])).toThrow(/contradicts/);
  expect(() => interpretRuffResult(1, JSON.stringify([finding]), [], [file])).toThrow(/outside/);
  expect(() => interpretRuffResult(1, '[', [file], [file])).toThrow();
});
