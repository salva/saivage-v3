<template>
  <details class="selected-context" data-testid="conversation-segment-context"
    :data-compaction-version="context.kind === 'compacted' ? page?.segment_version : undefined"
    :data-restart-version="context.kind === 'restarted' ? page?.segment_version : undefined"
    :open="page ? expanded : undefined">
    <summary v-if="page" @click.prevent="emit('disclose', $event.currentTarget as HTMLElement)">{{ context.kind === 'restarted' ? 'Conversation restarted' : 'Compaction' }}</summary>
    <summary v-else-if="context.kind === 'restarted'">Conversation restarted · from segment {{ context.source_version }}</summary>
    <summary v-else>Compacted context · from segment {{ context.source_version }}</summary>
    <template v-if="!page || expanded">
    <p v-if="context.kind === 'restarted'">Selected segment {{ version }} · prior dialogue was left behind. Work and restrictions remain. This did not launch the agent.</p>
    <p v-else>Selected segment {{ version }} · {{ context.continuation.kind === 'between_rounds' ? 'between rounds' : 'inherited open round' }}</p>
    <span>{{ context.protected_prompts.length }} retained instructions · recovery fact {{ context.required_model_facts.latestRecovery ? 'present' : 'absent' }} · refusal fact {{ context.required_model_facts.latestContentPolicyRefusal ? 'present' : 'absent' }}</span>
    <p>Current readers can include notices derived from retained facts; these do not prove a newly recorded event.</p>
    <details v-if="context.kind === 'compacted'" data-testid="compacted-summary" :open="!!page"><summary>Accumulated summary</summary>
      <p>Compacted historical summary, not a transcript row or execution/acceptance evidence.</p>
      <pre>{{ context.summary_text }}</pre>
    </details>
    <RetainedInstructionContext :context="context" />
    <template v-if="page">
      <details v-if="context.kind === 'compacted'" class="carried-entries">
        <summary>Retained entries ({{ context.timeline.retained_entry_count }})</summary>
        <p>Carried context, not new messages or evidence of delivery.</p>
        <ol>
          <li v-for="entry in page.entries.slice(0, context.timeline.retained_entry_count)" :key="entry.id">
            <details>
              <summary>{{ entry.role }} · {{ entry.kind }} · {{ entry.id }} · {{ entry.timestamp }}</summary>
              <p v-if="entry.kind === 'content_policy_refusal'">Prior content-policy refusal · see operator evidence for this entry.</p>
              <CodeBlock v-else :code="entry.content" :language="['tool_call','tool_result','activity'].includes(entry.kind) ? 'json' : 'text'" wrap copyable max-height="none" />
            </details>
          </li>
        </ol>
      </details>
      <div v-for="notice in page.notices" :key="notice.id" class="inherited-notice" :data-entry-id="notice.id" tabindex="-1">
        Inherited context · {{ notice.id }} · not a new event
        <pre>{{ notice.content }}</pre>
      </div>
      <RouterLink :to="{ name: 'agent-detail', params: { id: page.session_id }, query: { segment: String(context.source_version) } }">Inspect source segment {{ context.source_version }}</RouterLink>
    </template>
    <details :data-testid="context.kind === 'compacted' ? 'compacted-facts' : 'restart-facts'"><summary>Required model facts</summary>
      <p>Retained facts, not new recovery/refusal occurrences or liveness.</p>
      <p v-if="context.kind === 'compacted'">Latest record descriptors retain original coordinates and time, not new observations or reconstructed prompt/body bytes.</p>
      <RecordObservations v-for="fact in context.required_model_facts.latestRecordObservations" :key="`${fact.source.segmentVersion}:${fact.source.rowIndex}:${fact.observation.observed.view}`" :observations="[fact.observation]" :timestamp="fact.source.timestamp" :source-label="`segment ${fact.source.segmentVersion}, row ${fact.source.rowIndex}, ${fact.source.messageId}`" />
      <strong>Latest recovery notice — {{ context.required_model_facts.latestRecovery ? 'present' : 'absent' }}</strong>
      <pre v-if="context.required_model_facts.latestRecovery"><JsonText :text="JSON.stringify(context.required_model_facts.latestRecovery, null, 2)" /></pre>
      <strong>Latest content-policy refusal — {{ context.required_model_facts.latestContentPolicyRefusal ? 'present' : 'absent' }}</strong>
      <pre v-if="context.required_model_facts.latestContentPolicyRefusal"><JsonText :text="JSON.stringify(context.required_model_facts.latestContentPolicyRefusal, null, 2)" /></pre>
    </details>
    <details v-if="context.kind === 'compacted'" data-testid="compacted-source"><summary>Source and continuation</summary>
      <p>Source segment {{ context.source_version }} · covered through {{ context.covered_through_message_id }}</p>
      <p>Continuation context, not another activation entry.</p>
      <pre><JsonText :text="JSON.stringify(context.continuation, null, 2)" /></pre>
    </details>
    </template>
  </details>
</template>
<script setup lang="ts">
import type { AgentConversationResponse } from '../../api/types';
import type { ConversationPage } from '../../utils/agent-timeline';
import CodeBlock from '../content/CodeBlock.vue';
import RetainedInstructionContext from './RetainedInstructionContext.vue';
import JsonText from '../content/JsonText.vue';
import RecordObservations from '../conversation/RecordObservations.vue';
defineProps<{ context: NonNullable<AgentConversationResponse['segment_context']>; version: number | null; page?: ConversationPage; expanded?: boolean }>();
const emit = defineEmits<{ disclose: [summary: HTMLElement] }>();
</script>
<style scoped>
.selected-context { margin:0; padding:6px; border:1px solid var(--border); border-radius:6px; background:var(--surface-2); font-size:15px; line-height:1.5; color:var(--text); overflow-wrap:anywhere; }
p { margin:4px 0; color:var(--text); }
pre { white-space:pre-wrap; overflow-wrap:anywhere; margin:6px 0; }
summary { cursor:pointer; }
.selected-context > summary { padding: 4px; font-weight: 600; }
summary:focus-visible { outline: 2px solid var(--accent-2); }
.selected-context a { color:var(--accent-2); }
</style>
