import type { CardDiffEntry } from '../../cards/store-api.js';
import { summarizeChangedFields } from '../../cards/status-api.js';
import {
  cardLifecycleStateSchema,
  cardRecordSchema,
  outboundCardRecordSchema,
  type OutboundCardRecord,
  type CardRecord,
  outboundCardVersionChangeSchema,
  type CardVersionChange,
  type OrdinaryCardChangeField,
  type OutboundCardVersionChange,
} from '../../schemas/index.js';
import type { CardArtifact } from '../../persistence/index.js';
import { cardGitFactsSchema, type CardGitFacts } from '../../schemas/index.js';

export function projectGitFacts(value: unknown): CardGitFacts | null {
  return cardGitFactsSchema.nullable().parse(value);
}

export function projectCardRecordForOutbound(card: CardRecord): OutboundCardRecord {
  const parsed = cardRecordSchema.parse(card);
  return outboundCardRecordSchema.parse({
    id: parsed.id,
    git: projectGitFacts(parsed.git),
    type: parsed.type,
    child_membership: [...parsed.child_membership],
    active_child_order: [...parsed.active_child_order],
    title: parsed.title,
    lifecycle: parsed.lifecycle,
    created_by: parsed.created_by,
    created_at: parsed.created_at,
    updated_at: parsed.updated_at,
    version_seq: parsed.version_seq,
    status_text: parsed.status_text,
    status_text_updated_at: parsed.status_text_updated_at,
  });
}

export function projectCardVersionChangeForOutbound(
  change: CardVersionChange | null,
): OutboundCardVersionChange | null {
  if (change === null) return null;
  switch (change.kind) {
    case 'notification_enqueue':
    case 'notification_remove':
      return null;
    case 'status':
      return parseOutboundChange(change.change_reason, ['lifecycle'], null);
    case 'terminal': {
      const fields = ordinaryFields(change.changed_fields);
      return parseOutboundChange(summarizeChangedFields(fields), fields, null);
    }
    case 'update':
      return parseOutboundChange(
        change.change_summary,
        ordinaryFields(change.changed_fields),
        change.changed_by_actor,
      );
    case 'child_link':
    case 'git_source':
    case 'reorder':
      return parseOutboundChange(
        change.change_summary,
        ordinaryFields(change.changed_fields),
        null,
      );
    case 'delete':
      return parseOutboundChange(
        change.change_summary,
        ordinaryFields(change.changed_fields),
        change.changed_by_actor,
      );
  }
  return exhaustiveChangeKind(change.kind);
}

export function projectCardArtifactForOutbound(artifact: CardArtifact) {
  const change = projectCardVersionChangeForOutbound(artifact.change);
  return artifact.kind === 'card-version'
    ? { kind: artifact.kind, card: projectCardRecordForOutbound(artifact.card), change }
    : {
        kind: artifact.kind,
        final_card: projectCardRecordForOutbound(artifact.final_card),
        change,
      };
}

export function projectCardDiff(diff: CardDiffEntry[]): CardDiffEntry[] {
  return diff
    .filter((entry) => entry.field !== 'pending_notifications')
    .map((entry) => ({
      field: entry.field,
      before: projectDiffValue(entry.field, entry.before),
      after: projectDiffValue(entry.field, entry.after),
    }));
}

function projectDiffValue(field: string, value: unknown): unknown {
  switch (field) {
    case 'git':
      return projectGitFacts(value);
    case 'title':
      return typeof value === 'string' ? value : failDiffType(field);
    case 'status_text':
      return value === null || typeof value === 'string' ? value : failDiffType(field);
    case 'lifecycle':
      return cardLifecycleStateSchema.parse(value);
    case 'deleted':
      return typeof value === 'boolean' ? value : failDiffType(field);
    case 'id':
    case 'type':
    case 'child_membership':
    case 'active_child_order':
    case 'created_by':
    case 'created_at':
    case 'updated_at':
    case 'version_seq':
    case 'status_text_updated_at':
      return structuredClone(value);
    default:
      throw new Error(`Unknown card diff field '${field}'.`);
  }
}

function failDiffType(field: string): never {
  throw new Error(`Card diff field '${field}' has an invalid value.`);
}

function ordinaryFields(fields: readonly string[]): OrdinaryCardChangeField[] {
  return fields
    .filter((field) => field !== 'pending_notifications')
    .map((field) => (field === '__deleted__' ? 'deleted' : field))
    .map((field) => {
      const parsed = outboundCardVersionChangeSchema.shape.changed_fields.element.safeParse(field);
      if (!parsed.success) throw new Error(`Unknown outbound card change field '${field}'.`);
      return parsed.data;
    });
}

function parseOutboundChange(
  summary: string,
  changedFields: OrdinaryCardChangeField[],
  actor: OutboundCardVersionChange['actor'],
): OutboundCardVersionChange {
  return outboundCardVersionChangeSchema.parse({
    summary,
    changed_fields: changedFields,
    actor,
  });
}

function exhaustiveChangeKind(kind: never): never {
  throw new Error(`Unknown card change kind '${kind}'.`);
}
