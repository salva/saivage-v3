import { expect, it } from '@jest/globals';
import { sanitizeAnalystText } from '../../src/runtime/analyst-sanitization.js';

it('masks protected paths independently of assignment names and preserves ordinary text', () => {
  expect(
    sanitizeAnalystText(
      ` token=fixture-only\n normal=build/fixture.pem other='dir with space/id_ed25519' /home/fixture/.aws/config .env sample.env `,
    ),
  ).toBe(
    `token=fixture-only normal=[SECRET_PATH] other='[SECRET_PATH]' [SECRET_PATH] [SECRET_PATH] sample.env`,
  );
});

it('keeps the protected path marker whole at the excerpt boundary', () => {
  expect(sanitizeAnalystText(`${'x'.repeat(40)} normal=./fixture.key`, 13)).toBe('[SECRET_PATH]');
});
