import { describe, expect, it } from 'vitest';
import { shellTokens, type ShellTokenKind } from '../utils/shell-tokens';

function inspect(source: string) {
  const tokens = shellTokens(source);
  expect(tokens.map(token => token.text).join('')).toBe(source);
  expect(tokens.every(({ text }) => text.length && !/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/.test(text))).toBe(true);
  return (kind: ShellTokenKind) => tokens.filter(token => token.kind === kind).map(token => token.text);
}

describe('lossless shell display', () => {
  it('distinguishes command starts, assignments, redirections and list operators', () => {
    const of = inspect('  if A=1 B="$x" test x; then \\\r\n\tprintf x | grep x && ok || fail 2>>log; fi\r\n<in cat & wait');
    expect(of('command')).toEqual(['test', 'printf', 'grep', 'ok', 'fail', 'cat', 'wait']);
    expect(of('operator')).toEqual([';', '|', '&&', '||', '2>>', ';', '<', '&']);
    expect(of('control')).toEqual(['if', 'then', 'fi']);
    expect(of('parameter')).toEqual(['$x']);
  });

  it('keeps multiline quotes and escaped delimiters, and expands only eligible parameters', () => {
    const of = inspect('echo \'$x\n#literal\' "a\\"#\n$name ${other} \\$skip" $1 ${12} $? $# $$ $@ $! foo#bar \\# \\| # tail\r\nnext');
    expect(of('quote')).toEqual(["'$x\n#literal'", '"a\\"#\n', ' ', ' \\$skip"']);
    expect(of('comment')).toEqual(['# tail']);
    expect(of('parameter')).toEqual(['$name', '${other}', '$1', '${12}', '$?', '$#', '$$', '$@', '$!']);
    expect(of('command')).toEqual(['echo', 'next']);
    expect(of('operator')).toEqual([]);
  });

  it('keeps loop variables and list data out of command positions', () => {
    const of = inspect('for file in a b; do cat "$file"; done');
    expect(of('control')).toEqual(['for', 'in', 'do', 'done']);
    expect(of('command')).toEqual(['cat']);
  });

  it('keeps ordered heredocs literal until exact delimiter lines, resuming after tabs and CRLF', () => {
    const body = 'EOFx\r\n# $not | "\r\nEOF\r\n\t$still\r\n\tEND\r\n';
    const of = inspect(`cat <<'EOF' <<-"END"\r\n${body}echo $back\ncat <<LAST\n$unfinished`);
    expect(of('plain').join('')).toContain(body);
    expect(of('command')).toEqual(['cat', 'echo', 'cat']);
    expect(of('operator')).toEqual(['<<', '<<-', '<<']);
    expect(of('parameter')).toEqual(['$back']);
    expect(of('comment')).toEqual([]);
  });

  it('coalesces long plain runs and preserves escaped Unicode, unfinished quotes and tails', () => {
    const run = ' 🚀\\🚀'.repeat(30_000);
    expect(inspect(`go${run}`)('plain')).toEqual([run]);
    expect(inspect('🚀 "α $1 🌍\\')('quote')).toEqual(['"α ', ' 🌍\\']);
    expect(inspect("echo 'unfinished\n$no")('parameter')).toEqual([]);
    expect(shellTokens('')).toEqual([]);
  });
});
