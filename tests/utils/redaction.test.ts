import { expect, it, jest } from '@jest/globals';
import { projectDynamicForOutbound, redactUrl } from '../../src/redaction/index.js';

it('projects URL userinfo, query and fragment only at the selected URL slot', () => {
  expect(redactUrl('https://user:fixture@example.test/path?ordinary=value#frag')).toBe(
    'https://%5BREDACTED%5D:%5BREDACTED%5D@example.test/path?[REDACTED]',
  );
  expect(redactUrl('https://example.test/path')).toBe('https://example.test/path');
  expect(redactUrl('not a URL')).toBe('[INVALID_URL]');
});

it('copies own JSON entries, active cycles and independent siblings without calling toJSON', () => {
  const shared = JSON.parse('{"__proto__":{"note":"ordinary"},"password":true}');
  const toJSON = jest.fn();
  const source = { first: shared, second: shared, error: new Error('token=ordinary'), toJSON,
    list: [undefined, toJSON, shared], self: undefined as unknown };
  source.self = source;
  const result = projectDynamicForOutbound(source) as typeof source;
  expect(result).toStrictEqual({ first: shared, second: shared, error: 'token=ordinary',
    toJSON: undefined, list: [undefined, undefined, shared], self: '[Circular]' });
  expect(Object.hasOwn(result.first, '__proto__')).toBe(true);
  expect(result.first).not.toBe(result.second);
  expect(result.first).not.toBe(shared);
  expect(toJSON).not.toHaveBeenCalled();
});
