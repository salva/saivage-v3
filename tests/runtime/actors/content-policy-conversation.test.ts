import { afterEach, describe, expect, it } from '@jest/globals';
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { appendConversationBatch, initializeConversation, readConversation } from '../../../src/persistence/conversation-file.js';
import { providerConversationProjection } from '../../../src/runtime/actors/conversation-session.js';
import { agentMessageSchema, canonicalJson, CONTENT_POLICY_RETRY_TEXT, parseCanonicalContentPolicyRefusal } from '../../../src/schemas/index.js';
import { buildContentPolicyRefusalMessage, buildContentPolicyRetryMessage } from '../../../src/runtime/actors/content-policy-messages.js';
import { initProjectTree } from '../../helpers/canonical-project.js';
import { currentConversationSegmentPath } from '../../helpers/current-conversation-segment-path.js';
import { TEXT_ROW_POLICY } from '../../helpers/row-policy-fixtures.js';

const roots: string[] = [];
afterEach(() => { while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true }); });

describe('content-policy conversation rows', () => {
  it('builds strict fixed retry and exact canonical terminal evidence', () => {
    const sessionId = 'agent:executor:project' as const;
    const sourceInputId = '00000000-0000-4000-8000-000000000001';
    const retry = buildContentPolicyRetryMessage(sessionId, sourceInputId);
    expect(retry).toMatchObject({ role: 'user', kind: 'content_policy_retry', content: CONTENT_POLICY_RETRY_TEXT });
    expect(retry).not.toHaveProperty('tool');
    const marker = buildContentPolicyRefusalMessage({ sessionId, sourceInputId, candidate: { provider: 'test', account: null, model: 'model' }, providerResponse: 'terminal raw' });
    const parsed = parseCanonicalContentPolicyRefusal(marker.content);
    expect(parsed).toEqual({ version: 3, type: 'content_policy_refusal', source_input_id: sourceInputId, candidate: { provider: 'test', account: null, model: 'model' }, provider_response: 'terminal raw' });
    for (const content of [
      canonicalJson({ ...parsed, version: 1 }),
      canonicalJson({ ...parsed, version: 2, public_response_override: null }),
      canonicalJson({ ...parsed, public_response_override: null }),
      canonicalJson({ ...parsed, provider_response: 7 }),
      `${marker.content} `,
      '{not JSON}',
    ]) {
      expect(() => parseCanonicalContentPolicyRefusal(content)).toThrow();
      expect(() => agentMessageSchema.parse({ ...marker, content })).toThrow();
    }
    expect(marker).toMatchObject({ role: 'system', kind: 'content_policy_refusal' });
    expect(marker).not.toHaveProperty('tool');
  });

  it('appends the marker in one rows envelope and never projects physical evidence', () => {
    const root = mkdtempSync(join(tmpdir(), 'content-policy-conversation-')); roots.push(root); initProjectTree(root);
    const sessionId = 'agent:executor:project' as const;
    initializeConversation(root, sessionId);
    const sourceInputId = '00000000-0000-4000-8000-000000000001';
    const marker = buildContentPolicyRefusalMessage({ sessionId, sourceInputId, candidate: { provider: 'test', account: 'account', model: 'model' }, providerResponse: 'RAW-TERMINAL-EVIDENCE' });
    appendConversationBatch({ projectRoot: root }, [marker]);
    const envelope = JSON.parse(readFileSync(currentConversationSegmentPath(root, sessionId), 'utf8').trim());
    expect(envelope).toMatchObject({ version: 15, type: 'conversation-segment' });
    expect(envelope.rows.slice(1)).toEqual([marker]);
    const projected = providerConversationProjection(readConversation(root, sessionId), []);
    expect(projected.messages).toHaveLength(2);
    expect(projected.messages[0]).toMatchObject({ role: 'system', kind: 'synthetic_context', origin: 'context_boundary', block_identity: `${sessionId}:context-boundary` });
    expect(projected.messages[1]).toMatchObject({ role: 'user', kind: 'synthetic_context', origin: 'refusal_notice', block_identity: marker.id, content: expect.stringContaining(`/agents/${encodeURIComponent(sessionId)}?entry=${encodeURIComponent(marker.id)}`) });
    expect(JSON.stringify(projected)).not.toContain('RAW-TERMINAL-EVIDENCE');
  });

  it('rejects a complete old marker in a current envelope before any torn-tail truncation', () => {
    const root = mkdtempSync(join(tmpdir(), 'content-policy-conversation-')); roots.push(root); initProjectTree(root);
    const sessionId = 'agent:executor:project' as const;
    initializeConversation(root, sessionId);
    const marker = buildContentPolicyRefusalMessage({
      sessionId, sourceInputId: '00000000-0000-4000-8000-000000000001',
      candidate: { provider: 'test', account: null, model: 'model' }, providerResponse: 'old refusal fixture',
    });
    const old = { ...marker, content: canonicalJson({
      ...parseCanonicalContentPolicyRefusal(marker.content), version: 2, public_response_override: null,
    }) };
    const initial = {
      id: 'initial-text', session_id: sessionId, role: 'user', kind: 'text',
      content: 'Valid initial conversation row', context_policy: TEXT_ROW_POLICY,
      round_id: `r-user-${'0'.repeat(32)}`, message_index: 1, block_index: 0,
      timestamp: '2026-08-11T00:00:00.000Z',
    };
    appendConversationBatch({ projectRoot: root }, [agentMessageSchema.parse(initial)]);
    expect(readConversation(root, sessionId).sourceRows).toEqual([initial]);
    const path = currentConversationSegmentPath(root, sessionId);
    appendFileSync(path, `${JSON.stringify({ version: 15, type: 'conversation-segment', rows: [old] })}\n{torn`);
    const before = readFileSync(path);
    expect(() => readConversation(root, sessionId)).toThrow();
    expect(readFileSync(path)).toEqual(before);
  });
});
