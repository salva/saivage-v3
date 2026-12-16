import type { InlinePart } from './tool-presenters';
import type { TimelineRow } from './agent-timeline';
import { presentToolCall, presentToolResult } from './tool-presenters';
import { getToolPresenter } from './tool-presenters/presenters';
import type { SemanticSection, ToolResultPresentation } from './tool-presenters/types';
import { oneLine, pathLabel } from './tool-presenters/helpers';

function friendlyAction(name: string): string {
  return getToolPresenter(name)?.action ?? oneLine(name, 48);
}
export function inlinePartsText(parts: readonly InlinePart[]): string {
  return parts
    .map((part) =>
      part.kind === 'text'
        ? part.text
        : part.kind === 'file'
          ? (part.label ?? part.path)
          : part.kind === 'source-file'
            ? part.path
            : part.kind === 'entry' || part.kind === 'session'
              ? part.label
              : (part.fallbackLabel ?? part.id),
    )
    .join('')
    .trim();
}
export interface ToolDisplayModel {
  action: string;
  toolName: string;
  target: InlinePart[];
  status: InlinePart[];
  statusTone: ToolResultPresentation['status'];
  requestSections: SemanticSection[];
  resultSections: SemanticSection[];
}
export function buildToolDisplay(row: TimelineRow): ToolDisplayModel {
  const isCall = row.entry.kind === 'tool_call';
  const call = isCall
    ? presentToolCall(row.entry.content)
    : row.mate
      ? presentToolCall(row.mate.content)
      : null;
  const toolName = call?.name ?? row.entry.tool ?? 'tool';
  const resultEntry = isCall ? row.mate : row.entry;
  const requested = call?.headline[0];
  const requestedCardId = call && toolName === 'get_card'
    ? requested?.kind === 'card' ? requested.id : null
    : undefined;
  const result = resultEntry ? presentToolResult(resultEntry.content, { tool: toolName, requestedCardId }) : null;
  const summary = result ? oneLine(inlinePartsText(result.headline), 56) : '';
  const recorded = result?.target?.[0];
  const parts = call?.headline ?? result?.target ?? [];
  const target = parts.map((part): InlinePart => {
    if (part.kind === 'card') {
      const label = recorded?.kind === 'card' && recorded.id === requestedCardId
        ? recorded.fallbackLabel : part.fallbackLabel;
      const budget = parts.length > 1 ? 21 : 48;
      return { ...part, fallbackLabel: label && label !== part.id ? oneLine(label, budget) : pathLabel(part.id, budget) };
    }
    if (part.kind === 'text' && parts.length === 1) return { ...part, text: oneLine(part.text, 48) };
    return part;
  });
  return {
    action: isCall ? friendlyAction(toolName) : `Result · ${friendlyAction(toolName)}`,
    toolName,
    target,
    status: result
      ? [{ kind: 'text', text: [result.outcome, !call ? 'Requested context unavailable' : '', summary].filter(Boolean).join(' · ') }]
      : [{ kind: 'text', text: 'No result recorded' }],
    statusTone: result?.status ?? 'neutral',
    requestSections: call?.sections ?? [],
    resultSections: result?.sections ?? [],
  };
}
