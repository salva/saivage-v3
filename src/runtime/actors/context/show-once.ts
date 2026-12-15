import type { RenderedText } from '../../../schemas/index.js';

type TextPiece = Readonly<{ text: string; marked: boolean }>;

/** Split only complete, validated renders, before any range selection. */
export function splitRenderedText(render: RenderedText): TextPiece[] {
  const { text, show_once } = render;
  if (!show_once) return [{ text, marked: false }];
  const pieces: TextPiece[] = [];
  let cursor = 0;
  for (const { start, end } of show_once) {
    if (cursor < start) pieces.push({ text: text.slice(cursor, start), marked: false });
    pieces.push({ text: text.slice(start, end), marked: true });
    cursor = end;
  }
  if (cursor < text.length) pieces.push({ text: text.slice(cursor), marked: false });
  return pieces;
}

/** One instance per projection or request probe. Callers own authority/role scopes. */
export class ShowOnceWalk {
  readonly #seen = new Map<string, Map<string, number>>();

  has(scope: string, text: string): boolean {
    return this.#seen.get(scope)?.has(text) ?? false;
  }

  /** Visit a complete marked piece only. Returns the earlier witness order, if any. */
  visit(scope: string, text: string, order: number): number | undefined {
    let seen = this.#seen.get(scope);
    if (!seen) {
      seen = new Map();
      this.#seen.set(scope, seen);
    }
    const first = seen.get(text);
    if (first === undefined) seen.set(text, order);
    return first;
  }

  project(scope: string, render: RenderedText, order = 0): string {
    if (!render.show_once) return render.text;
    let output = '';
    for (const piece of splitRenderedText(render)) {
      if (!piece.marked || this.visit(scope, piece.text, order) === undefined) output += piece.text;
    }
    return output;
  }
}
