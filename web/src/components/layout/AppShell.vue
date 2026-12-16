<template>
  <div
    class="app-shell"
    :class="[
      `pane-${effectiveMobileActivePane}`,
      { 'analyst-pane-suppressed': suppressAnalystPane },
    ]"
  >
    <a href="#main-content" class="skip-link">Skip to content</a>
    <a v-if="showAnalystPane" href="#analyst-pane" class="skip-link">Skip to Analyst</a>

    <div class="workspace-shell">
      <GlobalStrip />

      <main id="main-content" ref="workspace" class="workspace-content" tabindex="-1">
        <div class="workspace-route-host">
          <div v-if="analystChat.identityState.kind === 'failed' && route.name !== 'agent-detail'" role="alert">
            Analyst availability is unavailable. {{ analystChat.identityState.error.message }}
          </div>
          <div v-if="inspectingDisabledAnalyst" class="analyst-disabled-notice" role="status">
            Internal Analyst interaction is disabled. Retained history is read-only; external operations do not create chat messages.
          </div>
          <router-view v-slot="{ Component }">
            <transition name="fade" mode="out-in">
              <component v-if="workspacePresentation === 'component'" :is="Component" />
              <div
                v-else-if="workspacePresentation === 'identity-pending'"
                class="workspace-identity-state"
                role="status"
                data-testid="analyst-identity-pending"
              >
                Loading Analyst identity…
              </div>
              <div
                v-else-if="workspacePresentation === 'identity-failed'"
                class="workspace-identity-state"
                role="alert"
                data-testid="analyst-identity-failed"
              >
                Analyst identity is unavailable.
              </div>
            </transition>
          </router-view>
        </div>
      </main>
    </div>

    <div v-if="showAnalystPane" id="analyst-pane" class="analyst-pane" @click.capture="revealToolDestination">
      <header class="analyst-pane-header" aria-label="Project">
        <span class="analyst-pane-project-name">{{ projectName }}</span>
      </header>
      <AnalystChatPanel />
    </div>

    <nav v-if="showAnalystPane" class="mobile-pane-switch" aria-label="Switch pane">
      <button
        type="button"
        class="pane-tab"
        :class="{ active: effectiveMobileActivePane === 'workspace' }"
        :aria-pressed="effectiveMobileActivePane === 'workspace'"
        @click="mobileActivePane = 'workspace'"
      >
        Workspace
      </button>
      <button
        v-if="showAnalystPane"
        type="button"
        class="pane-tab"
        :class="{ active: effectiveMobileActivePane === 'analyst' }"
        :aria-pressed="effectiveMobileActivePane === 'analyst'"
        @click="mobileActivePane = 'analyst'"
      >
        Analyst<span v-if="analystActivityDot" class="activity-dot" aria-hidden="true"></span>
      </button>
    </nav>

    <GlobalToaster />

    <Dialog
      :visible="showShortcutHelp"
      title-id="shortcut-help-title"
      @dismiss="showShortcutHelp = false"
    >
      <div class="shortcut-help">
        <div class="shortcut-help-header">
          <h2 id="shortcut-help-title" class="shortcut-help-title">Keyboard shortcuts</h2>
          <button
            type="button"
            class="shortcut-help-close"
            aria-label="Close"
            @click="showShortcutHelp = false"
          >
            &times;
          </button>
        </div>
        <dl class="shortcut-list">
          <div v-if="showAnalystPane" class="shortcut-row">
            <dt><kbd>/</kbd></dt>
            <dd>Focus Analyst chat</dd>
          </div>
          <div class="shortcut-row">
            <dt><kbd>?</kbd></dt>
            <dd>Show this help</dd>
          </div>
          <div class="shortcut-row">
            <dt><kbd>Esc</kbd></dt>
            <dd>Close dialog</dd>
          </div>
        </dl>
      </div>
    </Dialog>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, nextTick, onMounted, onUnmounted, watch } from 'vue';
import { useRoute } from 'vue-router';
import GlobalStrip from './GlobalStrip.vue';
import AnalystChatPanel from '../chat/AnalystChatPanel.vue';
import GlobalToaster from '../feedback/GlobalToaster.vue';
import Dialog from '../ui/Dialog.vue';
import { useRuntimeStore } from '../../stores/runtime';
import { useAnalystChat } from '../../stores/analystChat';
import { parseAgentDetailRouteParam } from '../../router/agent-session-route';

const runtimeStore = useRuntimeStore();
const analystChat = useAnalystChat();

const route = useRoute();

const projectName = computed(() => runtimeStore.projectId ?? 'saivage');
const mobileActivePane = ref<'workspace' | 'analyst'>('workspace');
const workspace = ref<HTMLElement>();
function revealToolDestination(event: MouseEvent): void {
  if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey
    || effectiveMobileActivePane.value !== 'analyst' || !(event.target instanceof Element)) return;
  const link = event.target.closest<HTMLAnchorElement>('a[data-tool-resource]');
  if (!link || link.target && link.target !== '_self' || !window.matchMedia('(max-width: 880px)').matches) return;
  mobileActivePane.value = 'workspace';
  if (event.detail === 0) void nextTick(() => {
    if (document.activeElement === document.body || document.activeElement?.closest('#analyst-pane'))
      workspace.value?.focus({ preventScroll: true });
  });
}
const showShortcutHelp = ref(false);
const analystActivityDot = computed(() => analystChat.internalEnabled && analystChat.sending);
const showAnalystPane = ref(false);
const workspacePresentation = ref<
  'component' | 'identity-pending' | 'identity-failed' | 'teardown'
>('component');
let presentationToken = 0;
let inspectorOwnsTranscript = false;
const routeAgentId = computed(() => {
  const parsed = parseAgentDetailRouteParam(route.params.id);
  return parsed.kind === 'valid' ? parsed.sessionId : null;
});
const suppressAnalystPane = computed(() => !showAnalystPane.value);
const inspectingDisabledAnalyst = computed(() =>
  route.name === 'agent-detail' && analystChat.identityState.kind === 'resolved' &&
  routeAgentId.value === analystChat.identityState.sessionId && !analystChat.internalEnabled,
);
const effectiveMobileActivePane = computed(() =>
  suppressAnalystPane.value ? 'workspace' : mobileActivePane.value,
);

async function reconcileConversationMounts(): Promise<void> {
  const token = ++presentationToken;
  const validAgentRoute = route.name === 'agent-detail' && routeAgentId.value !== null;
  const identity = analystChat.identityState;

  let target: 'component' | 'identity-pending' | 'identity-failed' = 'component';
  if (validAgentRoute && identity.kind === 'pending') target = 'identity-pending';
  if (validAgentRoute && identity.kind === 'failed') target = 'identity-failed';
  const matching =
    validAgentRoute &&
    identity.kind === 'resolved' &&
    routeAgentId.value === identity.sessionId;

  if (matching) {
    inspectorOwnsTranscript = true;
    showAnalystPane.value = false;
    workspacePresentation.value = 'teardown';
    await nextTick();
    if (token !== presentationToken) return;
    workspacePresentation.value = 'component';
    return;
  }

  if (inspectorOwnsTranscript) {
    workspacePresentation.value = 'teardown';
    await nextTick();
    if (token !== presentationToken) return;
  }
  inspectorOwnsTranscript = false;
  showAnalystPane.value = analystChat.internalEnabled;
  workspacePresentation.value = target;
}

watch(
  [() => route.name, routeAgentId, () => analystChat.identityState],
  () => void reconcileConversationMounts(),
  { immediate: true },
);

function handleKeydown(event: KeyboardEvent): void {
  if (document.body.hasAttribute('data-modal-open')) return;
  const target = event.target as HTMLElement;
  if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
    return;
  const key = event.key;
  if (key === '/' && !event.ctrlKey && !event.metaKey) {
    if (suppressAnalystPane.value) return;
    event.preventDefault();
    mobileActivePane.value = 'analyst';
    window.dispatchEvent(new CustomEvent('saivage:focus-chat'));
  }
  if (key === '?' && !event.ctrlKey && !event.metaKey) {
    event.preventDefault();
    showShortcutHelp.value = true;
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeydown);
  void analystChat.resolveIdentity().catch(() => {});
});

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeydown);
});
</script>

<style scoped>
.app-shell {
  display: grid;
  grid-template-columns: minmax(0, 3fr) minmax(280px, 1fr);
  grid-template-rows: 1fr;
  height: 100%;
  width: 100%;
  outline: none;
}

.app-shell.analyst-pane-suppressed {
  grid-template-columns: minmax(0, 1fr);
}

.skip-link {
  position: absolute;
  left: -9999px;
  top: 0;
  z-index: 200;
  background: var(--surface-2);
  color: var(--accent-2);
  padding: 8px 14px;
  border-radius: 0 0 8px 0;
  border: 1px solid var(--border);
  font-size: 12px;
}
.skip-link:focus {
  left: 0;
}

.workspace-shell {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

.workspace-content {
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  background: var(--bg);
}

.workspace-route-host {
  flex: 1;
  min-height: 0;
  overflow: auto;
}

.workspace-identity-state {
  display: grid;
  min-height: 100%;
  place-items: center;
  padding: 24px;
  color: var(--text-muted);
}

.analyst-disabled-notice {
  padding: 12px;
  color: var(--text-muted);
}

.analyst-pane {
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}

.analyst-pane-header {
  display: flex;
  align-items: center;
  min-height: 32px;
  padding: 0 12px;
  background: var(--surface-1);
  border-left: 1px solid var(--border);
  border-bottom: 1px solid var(--border);
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
  flex-shrink: 0;
}

.analyst-pane-project-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mobile-pane-switch {
  display: none;
}

@media (max-width: 880px) {
  .app-shell {
    grid-template-columns: 1fr;
    grid-template-rows: 1fr auto;
  }

  .app-shell.pane-workspace .workspace-shell {
    display: grid;
  }
  .app-shell.pane-workspace .analyst-pane {
    display: none;
  }
  .app-shell.pane-analyst .workspace-shell {
    display: none;
  }
  .app-shell.pane-analyst .analyst-pane {
    display: flex;
    min-height: 0;
    overflow: hidden;
  }

  .analyst-pane {
    width: 100%;
    height: 100%;
  }

  .mobile-pane-switch {
    display: flex;
    gap: 0;
    background: var(--surface-1);
    border-top: 1px solid var(--border);
    flex-shrink: 0;
    z-index: 10;
  }

  .pane-tab {
    flex: 1;
    padding: 8px 12px;
    border: none;
    background: none;
    color: var(--text-muted);
    font: inherit;
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
  }

  .pane-tab.active {
    color: var(--accent-2);
    box-shadow: inset 0 -2px 0 var(--accent-2);
  }

  .activity-dot {
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: var(--accent-2);
    animation: activity-pulse 1.4s ease-in-out infinite;
  }

  @keyframes activity-pulse {
    0%,
    100% {
      opacity: 0.4;
    }
    50% {
      opacity: 1;
    }
  }
}

.shortcut-help {
  min-width: 280px;
  max-width: 400px;
}
.shortcut-help-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 16px;
}
.shortcut-help-title {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: var(--text);
}
.shortcut-help-close {
  background: none;
  border: none;
  font-size: 20px;
  color: var(--text-muted);
  cursor: pointer;
  padding: 0;
  line-height: 1;
}
.shortcut-list {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.shortcut-row {
  display: flex;
  align-items: baseline;
  gap: 12px;
}
.shortcut-row dt {
  flex-shrink: 0;
  min-width: 80px;
}
.shortcut-row dd {
  margin: 0;
  color: var(--text);
  font-size: 13px;
}
kbd {
  display: inline-block;
  padding: 1px 6px;
  border: 1px solid var(--border-strong);
  border-radius: 4px;
  background: var(--surface-2);
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 11px;
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.15s ease;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>
