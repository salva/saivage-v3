const node = 'Previous process node';
const outcome = 'Accepted outcome';
const urls = 'Accepted record URLs selected by the framework for this result';
const summary =
  "Previous agent's summary (citations are references, not evidence of selection for this result)";

export function transitionText(
  source: string,
  result: string,
  records: string[],
  authored: string,
) {
  return JSON.stringify({
    [node]: source,
    [outcome]: result,
    [urls]: records,
    [summary]: authored,
  });
}

export function isTransitionText(content: string) {
  return content.startsWith(`{"${node}":`);
}

export function isTransitionRow(row: { role: string; kind: string; content: string }) {
  return row.role === 'user' && row.kind === 'text' && isTransitionText(row.content);
}

export function decodeTransition(content: string) {
  const data = JSON.parse(content) as {
    [node]: string;
    [outcome]: string;
    [urls]: string[];
    [summary]: string;
  };
  return { node: data[node], outcome: data[outcome], urls: data[urls], summary: data[summary] };
}
