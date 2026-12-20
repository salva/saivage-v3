export type ShellTokenKind = 'command' | 'control' | 'quote' | 'parameter' | 'operator' | 'comment' | 'plain';
interface ShellToken { kind: ShellTokenKind; text: string }

const controls = new Set(['if', 'then', 'elif', 'else', 'fi', 'while', 'until', 'for', 'in', 'do', 'done', 'case', 'esac', 'function', '{', '}', '!']);

/** Decorate source slices only. No evaluation or nested shell grammar. */
export function shellTokens(source: string): ShellToken[] {
  const tokens: ShellToken[] = [];
  const parameter = /\$(?:[a-zA-Z_]\w*|[0-9@*#?$!-]|\{(?:[a-zA-Z_]\w*|\d+|[@*#?$!-])\})/y;
  const assignment = /[a-zA-Z_]\w*\+?=/y;
  const loopVariable = /[ \t]+[a-zA-Z_]\w*/y;
  const operator = /\d*(?:<<<|<<-|<<|>>|[<>]&|<>|>\||[<>])|&>>?|&&|\|[|&]|[;|&()]/y;
  const delimiter = /[ \t]*(?:'([^'\r\n]*)'|"([^"\r\n]*)"|\\?([\w.-]+))(?=[ \t\r\n;|&()<>]|$)/y;
  const pending: { end: string; stripTabs: boolean }[] = [];
  let i = 0;
  let emitted = 0;
  let command = true;
  let redirect = false;
  let inWord = false;

  // Leave undecorated runs pending until the next colored slice.
  function emit(kind: ShellTokenKind, start: number) {
    if (emitted < start) tokens.push({ kind: 'plain', text: source.slice(emitted, start) });
    if (start < i) tokens.push({ kind, text: source.slice(start, i) });
    emitted = i;
  }
  function match(pattern: RegExp) {
    pattern.lastIndex = i;
    return pattern.exec(source);
  }
  function expansion(quoteStart?: number) {
    const found = match(parameter);
    if (!found) return false;
    if (quoteStart !== undefined) emit('quote', quoteStart);
    const start = i;
    i += found[0].length;
    emit('parameter', start);
    return true;
  }
  function escape() {
    i++;
    if (source.startsWith('\r\n', i)) i += 2;
    else if (i < source.length) i += source.codePointAt(i)! > 0xffff ? 2 : 1;
  }
  function quote(mark: string) {
    let start = i++;
    while (i < source.length) {
      if (source[i] === mark) { i++; break; }
      if (mark === '"' && source[i] === '\\') escape();
      else if (mark === '"' && source[i] === '$' && expansion(start)) {
        start = i;
      } else i++;
    }
    emit('quote', start);
  }
  function skipBodies() {
    for (const { end, stripTabs } of pending) {
      while (i < source.length) {
        const newline = source.indexOf('\n', i);
        if (newline < 0) { i = source.length; break; }
        if (stripTabs) while (source[i] === '\t') i++;
        const line = source.slice(i, source[newline - 1] === '\r' ? newline - 1 : newline);
        i = newline + 1;
        if (line === end) break;
      }
    }
    pending.length = 0;
  }

  while (i < source.length) {
    const start = i;
    const c = source[i];
    if (c === '\n') {
      i++;
      skipBodies();
      command = true;
      redirect = inWord = false;
    } else if (/[ \t\r]/.test(c)) {
      i++;
      inWord = false;
    } else if (!inWord && c === '#') {
      while (i < source.length && !/[\r\n]/.test(source[i])) i++;
      emit('comment', start);
    } else if (c === '\\' && (source[i + 1] === '\n' || source.startsWith('\r\n', i + 1))) {
      escape();
    } else {
      const op = !inWord || /[;|&()<>]/.test(c) ? match(operator)?.[0] : undefined;
      if (op) {
        i += op.length;
        emit('operator', start);
        inWord = false;
        redirect = /[<>]/.test(op);
        if (!redirect) command = true;
        if (/^\d*<<-?$/.test(op)) {
          const found = match(delimiter);
          if (found) {
            pending.push({ end: found[1] ?? found[2] ?? found[3], stripTabs: op.endsWith('-') });
            i += found[0].length;
            redirect = false;
          }
        }
        continue;
      }
      const prefix = command && !redirect && !inWord && match(assignment);
      if (prefix) {
        i += prefix[0].length;
        inWord = true;
        continue;
      }
      const head = command && !redirect && !inWord;
      if (head) command = false;
      inWord = true;
      redirect = false;
      if (c === "'" || c === '"') quote(c);
      else if (c === '$' && expansion()) continue;
      else {
        do {
          if (source[i] === '\\') escape();
          else i++;
        } while (i < source.length && !/[ \t\r\n;|&()<>'"$]/.test(source[i]));
        if (head) {
          const word = source.slice(start, i);
          const control = controls.has(word);
          emit(control ? 'control' : 'command', start);
          command = control && word !== 'in';
          if (word === 'for') i += match(loopVariable)?.[0].length ?? 0;
        }
      }
    }
  }
  emit('plain', i);
  return tokens;
}
