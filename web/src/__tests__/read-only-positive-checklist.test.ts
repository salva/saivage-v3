import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import cockpitViewSource from '../views/CockpitView.vue?raw';
import conversationsFacetSource from '../components/cockpit/CardConversationsFacet.vue?raw';
import exactSessionRouteSource from '../composables/useExactSessionRoute.ts?raw';
import systemViewSource from '../views/SystemView.vue?raw';
import filesViewSource from '../views/FilesView.vue?raw';
import agentsPanelSource from '../components/debug/AgentsPanel.vue?raw';
import doctorPanelSource from '../components/debug/DoctorPanel.vue?raw';
import errorsPanelSource from '../components/debug/ErrorsPanel.vue?raw';
import graphsPanelSource from '../components/debug/GraphsPanel.vue?raw';
import mcpPanelSource from '../components/debug/McpPanel.vue?raw';
import operatorControlPanelSource from '../components/debug/OperatorControlPanel.vue?raw';
import processesPanelSource from '../components/debug/ProcessesPanel.vue?raw';
import statePanelSource from '../components/debug/StatePanel.vue?raw';
import cardFlowHeaderSource from '../components/cockpit/CardFlowHeader.vue?raw';
import cardsTreeSource from '../components/cards/CardsTreeView.vue?raw';
import cardOverviewFacetSource from '../components/cockpit/CardOverviewFacet.vue?raw';
import participantRailSource from '../components/cockpit/ParticipantRail.vue?raw';
import restartDialogSource from '../components/cockpit/RestartServerDialog.vue?raw';
import agentConversationSource from '../components/agents/AgentConversationView.vue?raw';
import rawLlmPanelSource from '../components/agents/RawLlmExchangePanel.vue?raw';
import selectedCompactedContextSource from '../components/agents/SelectedCompactedContext.vue?raw';
import retainedInstructionContextSource from '../components/agents/RetainedInstructionContext.vue?raw';
import contextBlockSource from '../components/conversation/ContextBlock.vue?raw';
import debugAgentDetailSource from '../components/agents/DebugAgentDetail.vue?raw';
import analystChatPanelSource from '../components/chat/AnalystChatPanel.vue?raw';
import agentTimelineSource from '../composables/useAgentTimeline.ts?raw';
import CodeBlock from '../components/content/CodeBlock.vue';
import ErrorsPanel from '../components/debug/ErrorsPanel.vue';
import routerSource from '../router.ts?raw';
import appShellSource from '../components/layout/AppShell.vue?raw';

const removedMutationTokens = new RegExp([
  'createCard',
  'updateCard',
  'deleteCard',
  'startProject',
  'pauseRuntime',
  'resumeRuntime',
  'acknowledgeNotification',
  'terminateProcess',
  'clearAllNotes',
  'deleteNote',
  'acknowledgeNote',
  ['list', 'Notifications'].join(''),
  ['list', 'Notes'].join(''),
  ['fetch', 'Notifications'].join(''),
  ['fetch', 'Notes'].join(''),
  ['Notification', 'Record'].join(''),
  ['Notifications', 'ListResponse'].join(''),
  ['NoteQueue', 'Entry'].join(''),
  ['Notes', 'ListResponse'].join(''),
].join('|'));

describe('read-only positive checklist', () => {
  it('offers Errors refresh without exposing retained observations during a pending or failed read', async () => {
    const prior = {
      id: 'synthetic-diagnostic',
      source: 'runtime',
      type: 'runtime_diagnostic',
      severity: 'error' as const,
      message: 'Retained synthetic failure',
      details: '{ "source": "synthetic" }',
      timestamp: '2026-10-07T00:00:00Z',
    };
    const wrapper = mount(ErrorsPanel, { props: {
      errorsLoading: true,
      errorsError: null,
      errorsObservedAt: null,
      errorsTotal: 0,
      errors: [],
      errorSourceEntries: [],
    } });
    const expectHiddenObservation = () => {
      expect(wrapper.text()).not.toContain('Last successful read');
      expect(wrapper.text()).not.toContain('No errors recorded.');
      expect(wrapper.text()).not.toContain(prior.message);
      expect(wrapper.find('code').exists()).toBe(false);
    };
    expect(wrapper.text()).toContain('Loading errors...');
    expectHiddenObservation();

    const observedAt = '2026-10-08T11:30:45.123Z';
    await wrapper.setProps({
      errorsObservedAt: observedAt,
      errorsTotal: 1,
      errors: [prior],
      errorSourceEntries: [{ source: prior.source, errors: [prior] }],
    });
    expect(wrapper.get('button').attributes('disabled')).toBeDefined();
    expectHiddenObservation();

    await wrapper.setProps({ errorsLoading: false, errorsError: 'Unauthorized' });
    expect(wrapper.text()).toContain('Failed to load');
    expect(wrapper.text()).toContain('Unauthorized');
    expectHiddenObservation();
    const refresh = wrapper.get('button');
    expect(refresh.text()).toBe('Refresh');
    expect(refresh.attributes('disabled')).toBeUndefined();
    await refresh.trigger('click');
    expect(wrapper.emitted('refresh')).toEqual([[]]);

    await wrapper.setProps({ errorsError: null, errorsTotal: 0, errors: [], errorSourceEntries: [] });
    expect(wrapper.text()).toContain('No errors recorded.');
    expect(wrapper.text()).toContain('Last successful read');
    expect(wrapper.get('time').attributes('datetime')).toBe(observedAt);
    expect(refresh.attributes('disabled')).toBeUndefined();
    expect(wrapper.findAll('button')).toHaveLength(1);
    expect(wrapper.find('a').exists()).toBe(false);
  });

  it('keeps representative passive controls on each operator surface', () => {
    const surfaces = [
      cockpitViewSource,
      conversationsFacetSource,
      exactSessionRouteSource,
      systemViewSource,
      filesViewSource,
      agentsPanelSource,
      doctorPanelSource,
      errorsPanelSource,
      graphsPanelSource,
      mcpPanelSource,
      operatorControlPanelSource,
      processesPanelSource,
      statePanelSource,
    ].join('\n');

    // CockpitView: tree expand/collapse, exact selection, and facet navigation remain.
    expect(cockpitViewSource).toContain('@toggle="toggleTreeNode"');
    expect(cockpitViewSource).toContain('@select="selectCard"');
    expect(cockpitViewSource).toContain(':to="facetLink(item.id)"');
    expect(cockpitViewSource).not.toContain('view-tab');
    expect(cockpitViewSource).not.toContain('Card Tree');

    // The singular route table has no legacy destinations or redirects.
    expect(routerSource).not.toContain('/dashboard');
    expect(routerSource).not.toContain("'debug'");
    expect(routerSource).not.toContain("redirect");
    expect(appShellSource).not.toContain("id: 'timeline'");

    // Exact routes resolve scope before the shared cockpit mounts one exact reader.
    expect(exactSessionRouteSource).toContain('getAgentSession');
    expect(cockpitViewSource).toContain('CardConversationsFacet');
    expect(conversationsFacetSource).toContain('AgentConversationView');
    expect(cockpitViewSource).toContain(':flow-unavailable="cardUnavailable"');
    expect(cockpitViewSource).not.toContain('Back to card');
    expect(cardFlowHeaderSource).toContain('Card flow unavailable');

    // SystemView: passive section switching, refresh/fetch, and file-browse navigation remain.
    expect(systemViewSource).toContain('@click="setSection(section.id)"');
    expect(systemViewSource).toContain('@refresh="refreshOperatorControl"');
    expect(systemViewSource).not.toContain('timeline-kind-filter');
    expect(systemViewSource).toContain('debugStore.fetchProcesses()');
    expect(processesPanelSource).toContain("emit('browse-log', logEntry.value)");
    expect(operatorControlPanelSource).toContain("emit('refresh')");
    expect(systemViewSource).not.toContain('browseQuarantineItem');

    // FilesView: read-only file refresh, breadcrumb/directory navigation, safe preview, and close remain.
    expect(filesViewSource).toContain('@click="refreshActiveRoot"');
    expect(filesViewSource).toContain("@click=\"goToRoot('meta')\"");
    expect(filesViewSource).toContain("@click=\"goToRoot('output')\"");
    expect(filesViewSource).toContain('@click="openDirectory(crumb.path)"');
    expect(filesViewSource).toContain('fileStore.fetchFileContent(entry.path)');
    expect(filesViewSource).toContain('fileStore.clearViewedFile()');

    // The inspector keeps exact history, individual disclosures, Jump and provider metadata.
    expect(agentConversationSource).toContain('Segment history');
    expect(agentConversationSource).toContain('@click="selectVersion(version.version)"');
    expect(agentConversationSource).toContain('@click="selectVersion(null)"');
    expect(agentConversationSource).toContain('@click="jumpToLatest"');
    expect(agentConversationSource).toContain('SelectedCompactedContext');
    for (const summary of ['Accumulated summary', 'Required model facts', 'Source and continuation']) {
      expect(selectedCompactedContextSource).toContain(`<summary>${summary}</summary>`);
    }
    expect(retainedInstructionContextSource).toContain('<summary>Retained instructions (');
    expect(contextBlockSource).toContain('<summary>Recorded system context</summary>');
    expect(agentConversationSource).not.toContain('Expand all');
    expect(agentConversationSource).not.toContain('Collapse all');
    expect(agentConversationSource).toContain('class="technical-details" @toggle="rawPanelOpen = ($event.currentTarget as HTMLDetailsElement).open"');
    expect(agentConversationSource).toContain('<RawLlmExchangePanel v-if="rawPanelOpen"');
    expect(rawLlmPanelSource).toContain('onMounted(() => {');
    expect(rawLlmPanelSource).toContain('agentStore.beginLlmExchangeSelection(props.sessionId)');
    expect(rawLlmPanelSource).toContain('liveSync.openLlmExchange(props.sessionId,');
    expect(rawLlmPanelSource).toContain('onUnmounted(() => {');
    expect(rawLlmPanelSource).toContain('closeExchange?.()');
    expect(rawLlmPanelSource).toContain('agentStore.clearLlmExchange(exchangeToken)');
    expect(agentConversationSource).toContain('ConversationTimeline');
    expect(analystChatPanelSource).toContain('ConversationTimeline');
    expect(analystChatPanelSource).toContain('useAgentTimeline');
    expect(agentTimelineSource).toContain('jumpToLatest');
    expect(agentTimelineSource).toContain('unseenCount');
    expect(agentTimelineSource).not.toContain('autoScrollPaused');
    expect(agentTimelineSource).not.toContain('toggleAutoScrollPause');
    expect(agentConversationSource).toContain('Jump to latest');
    expect(analystChatPanelSource).toContain('Jump to latest');
    expect(debugAgentDetailSource).toContain('timelineControls.jumpToLatest');
    expect(agentConversationSource).not.toContain('Pause auto-scroll');
    expect(analystChatPanelSource).not.toContain('Pause auto-scroll');
    expect(debugAgentDetailSource).not.toContain('Pause auto-scroll');
    expect(agentTimelineSource).not.toContain('modelLabel');
    for (const reader of [debugAgentDetailSource, analystChatPanelSource, agentConversationSource]) {
      expect(reader).toContain('useConversationHistory(');
      expect(reader).toContain('@older="history.load"');
      expect(reader).toContain('useAgentTimeline(');
    }
    expect(analystChatPanelSource).not.toMatch(/state-panel|message-bubble|message-badges|pending-tool|chat-composer|composer-input|primary-btn/);

    // Card flow header, facets, and tree navigation remain read-only positive paths.
    expect(cardFlowHeaderSource).toContain('Workflow &amp; technical details');
    expect(cardFlowHeaderSource).not.toContain('@click="activate');
    expect(cardOverviewFacetSource).toContain('Recorded result and records');
    expect(participantRailSource).toContain('Configured node/role');
    expect(restartDialogSource).toContain('RESTART SERVER');
    expect(restartDialogSource).not.toContain('window.prompt');
    expect(cardsTreeSource).toContain("emit('toggle', id)");
    expect(cardsTreeSource).toContain("emit('select', node.card.id)");

    expect(surfaces).not.toMatch(removedMutationTokens);
  });

  it('keeps copy operational for read-only code previews', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { clipboard: { writeText } },
    });

    const wrapper = mount(CodeBlock, {
      props: { code: 'read-only artifact', language: 'text', copyable: true },
    });

    await wrapper.find('button.code-block__copy').trigger('click');
    await Promise.resolve();

    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith('read-only artifact');
  });
});
