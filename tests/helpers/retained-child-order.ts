import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import {
  cardHeadSchema,
  cardVersionArtifactSchema,
  ordinaryCardPayload,
  validateCardTransition,
} from '../../src/persistence/canonical-card-artifacts.js';
import { cardHeadFile, cardHistoryFile } from '../../src/persistence/layout.js';
import type { CardRecord, CardVersionChange } from '../../src/schemas/index.js';

/** Synthetic prior-release bytes for disposable projects; never a live writer. */
export function retainedChildOrder(parent: CardRecord, activeChildOrder: string[]) {
  const entry_id = randomUUID();
  const changed_at = new Date(Date.parse(parent.updated_at) + 1).toISOString();
  return {
    card: { ...parent, active_child_order: activeChildOrder, version_seq: parent.version_seq + 1, updated_at: changed_at },
    change: {
      entry_id, kind: 'reorder', card_id: parent.id, resulting_version: parent.version_seq + 1,
      changed_at, changed_by_actor: 'runtime', changed_by_surface: 'runtime',
      changed_fields: ['active_child_order'], change_summary: 'children reordered', change_reason: 'children reordered', terminal_summary: null,
    } satisfies CardVersionChange,
  };
}

export function installRetainedChildOrder(root: string, parent: CardRecord, order: string[]) {
  const { card, change } = retainedChildOrder(parent, order);
  validateCardTransition(parent, card, change, 'retained-order fixture', 'history');
  const path = cardHeadFile(root, parent.id);
  const prior = cardHeadSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  const reference = { entry_id: change.entry_id, version: card.version_seq };
  const artifact = {
    format_version: 8, kind: 'card-version', ...reference, card_id: card.id,
    committed_at: card.updated_at, card: ordinaryCardPayload(card), predecessor: prior.ordinary, change,
  };
  cardVersionArtifactSchema.parse(artifact);
  const artifactPath = cardHistoryFile(root, card.id, reference.entry_id);
  writeFileSync(artifactPath, JSON.stringify(artifact), { flag: 'wx' });
  const head = cardHeadSchema.parse({ ...prior, head_id: randomUUID(), ordinary: reference, version_seq: reference.version, updated_at: card.updated_at });
  // Replace rather than clobber the current inode, leaving any hardlinked previous bytes alone.
  const fixtureHead = `${path}.${randomUUID()}`;
  writeFileSync(fixtureHead, JSON.stringify(head), { flag: 'wx' });
  renameSync(fixtureHead, path);
  return { artifactPath, artifact };
}
