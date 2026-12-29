import type { AgentConversationEntry } from '../../api/types';
import type { ConversationPage } from './conversation-window';
import type { ImageContext } from '../conversation-images';
export type TimelineRoundKind = 'pre' | 'user' | 'assistant' | 'compacted' | 'restarted';
export interface ParsedRoundId { kind: TimelineRoundKind }
export interface TimelineRow {
  key?: string;
  owner?: ImageContext;
  entry: AgentConversationEntry;
  mate: AgentConversationEntry | null;
  interveningEntries?: number;
  resultAfterCompaction?: boolean;
}
export interface TimelineRound {
  boundary?: ConversationPage;
  id: string;
  kind: TimelineRoundKind;
  position: number;
  entries: AgentConversationEntry[];
  rows: TimelineRow[];
}
export interface AgentTimeline {
  rounds: TimelineRound[];
  aliases?: Map<string, string>;
}
