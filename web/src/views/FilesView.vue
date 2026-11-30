<template>
  <div class="files-layout" data-testid="route-files" tabindex="-1">
    <StatusBanner
      v-if="(!sourcePreview && activeListingAge === 'aged') || unauthorized"
      class="files-status-banner"
      :tone="unauthorized ? 'unauthorized' : 'stale'"
      :message="unauthorized ? 'Files are unavailable: this browser is not authorized for the operator API. Public docs at /docs/ remain available.' : 'This directory listing was read at least 30 seconds ago. Refresh to read it again.'"
      data-testid="files-status-banner"
    />

    <StatusBanner v-if="!sourcePreview && activeError" class="files-status-banner" tone="danger" :message="activeError" data-testid="files-list-error" />

    <Panel v-if="sourcePreview" aria-label="Current source preview" data-testid="files-source-preview">
      <PanelHeader title="Current source preview">
        <template #actions>
          <button class="btn" @click="goToRoot('meta')">Metadata</button>
          <button class="btn" @click="goToRoot('output')">Output</button>
          <button class="btn" :disabled="contentLoading" data-testid="files-refresh" @click="refreshActiveRoot">Refresh preview</button>
        </template>
      </PanelHeader>
      <p>This is the current original source, not the indexed observation. It may have changed or moved. Opening it does not refresh the index.</p>
    </Panel>

    <Panel v-else class="file-browser" :padded="false" :aria-label="activeRootLabel" data-testid="files-canonical-panel">
      <PanelHeader :title="activeRootLabel">
        <template #meta><span class="code-inline root-label">{{ activeRootPath }}/</span></template>
        <template #actions>
          <div class="root-switcher" role="group" aria-label="File root">
            <button class="pill" :aria-pressed="activeRoot === 'meta'" @click="goToRoot('meta')">Metadata</button>
            <button class="pill" :aria-pressed="activeRoot === 'output'" @click="goToRoot('output')">Output</button>
          </div>
          <button class="btn refresh-button" :disabled="activeLoading" title="Refresh" data-testid="files-refresh" @click="refreshActiveRoot">↻</button>
        </template>
      </PanelHeader>
      <div class="file-breadcrumbs" data-testid="files-breadcrumbs">
        <button
          v-for="(crumb, idx) in activeBreadcrumbs"
          :key="crumb.path"
          class="pill crumb-button"
          :aria-pressed="idx === activeBreadcrumbs.length - 1"
          @click="openDirectory(crumb.path)"
        >{{ crumb.label }}</button>
      </div>

      <ViewState v-if="activeLoading" class="loading-state" state="loading" title="Loading files" data-testid="files-loading" />
      <div v-else class="file-list" data-testid="files-list">
        <SelectableRow
          v-for="entry in activeFiles"
          :key="entry.path"
          class="file-entry"
          :class="{ 'is-dir': entry.type === 'directory' }"
          @select="openEntry(entry)"
        >
          <span class="entry-icon">{{ entry.type === 'directory' ? '📁' : fileIcon(entry.name) }}</span>
          <span class="entry-name">{{ entry.name }}</span>
          <span v-if="entry.type === 'file' && entry.size != null" class="entry-size">{{ fmtSize(entry.size) }}</span>
          <span class="entry-modified" :title="timestampTitle(entry.modifiedAt)">{{ fmtDate(entry.modifiedAt) }}</span>
        </SelectableRow>
        <ViewState v-if="activeFiles.length === 0 && activeListingAge !== 'unobserved' && !activeError" class="empty-state" state="empty" title="No files" data-testid="files-empty" />
      </div>
    </Panel>

    <div v-if="viewedFilePath" class="file-viewer" data-testid="files-viewer">
      <PanelHeader class="viewer-header" :title="viewedFilePath">
        <template #actions><button class="btn viewer-close-btn" @click="sourcePreview ? goToRoot('meta') : fileStore.clearViewedFile()">X</button></template>
      </PanelHeader>
      <ViewState v-if="contentLoading" class="viewer-loading" state="loading" title="Loading preview" />
      <ViewState v-else-if="viewerState !== 'ready'" class="viewer-state" :class="viewerStateClass" :state="viewerStateTone === 'danger' ? 'error' : 'stale'" :tone="viewerStateTone" :title="viewerStateTitle" :message="viewerStateMessage" />
      <div v-else-if="viewedFile" class="viewer-content">
        <button v-if="'image' in viewedFile" @click="imagePath = viewedFilePath">Inspect image · Current source</button>
        <template v-else>
        <StatusBanner v-if="viewedFile.sensitivity === 'sensitive-redacted'" class="viewer-redaction-notice" tone="neutral" message="This effective configuration view masks configured secret fields." />
        <CodeBlock v-if="isJsonContent" :code="viewedFile.content" language="json" copyable />
        <DocumentFrame v-else-if="isMarkdownContent" :title="viewedFilePath" :name="viewedFilePath">
          <MarkdownText :source="viewedFile.content" />
        </DocumentFrame>
        <CodeBlock v-else :code="viewedFile.content" language="text" copyable wrap />
        </template>
      </div>
    </div>
  </div>
  <ImagePreviewDialog v-if="imagePath" :selection="fileImageSelection" @close="imagePath = ''" />
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import ImagePreviewDialog from '../files/ImagePreviewDialog.vue';
import { useRoute, useRouter } from 'vue-router';
import { storeToRefs } from 'pinia';
import { useFileStore } from '../stores/files';
import { useSyncStore } from '../stores/sync';
import { formatRecentTimestamp, timestampTitle } from '../utils/timestamp';
import CodeBlock from '../components/content/CodeBlock.vue';
import DocumentFrame from '../components/content/DocumentFrame.vue';
import MarkdownText from '../components/content/MarkdownText.vue';
import Panel from '../components/ui/Panel.vue';
import PanelHeader from '../components/ui/PanelHeader.vue';
import SelectableRow from '../components/ui/SelectableRow.vue';
import StatusBanner from '../components/ui/StatusBanner.vue';
import ViewState from '../components/ui/ViewState.vue';
import type { FileEntry } from '../api/types';
import type { Tone } from '../utils/status';

type FileRoot = 'meta' | 'output';

const route = useRoute();
const imagePath = ref('');
const fileImageSelection = computed(() => ({ kind: 'file' as const, path: imagePath.value }));
const router = useRouter();
const fileStore = useFileStore();
const liveSyncStore = useSyncStore();
const {
  metaFiles, metaLoading, metaBreadcrumbs,
  outputFiles, outputLoading, outputBreadcrumbs,
  viewedFile, viewedFilePath, contentLoading,
  isJsonContent, isMarkdownContent,
  metaError, outputError, metaListingAge, outputListingAge,
  viewerError, viewerState, unauthorized,
} = storeToRefs(fileStore);

const activeRoot = computed<FileRoot>(() => route.query.root === 'output' ? 'output' : 'meta');
const sourcePreview = computed(() => route.query.preview === 'source');
watch([viewedFilePath, () => route.fullPath], () => { imagePath.value = ''; });
const activeRootPath = computed(() => activeRoot.value === 'meta' ? '.saivage' : '.saivage/work');
const activeRootLabel = computed(() => activeRoot.value === 'meta' ? 'Metadata' : 'Output');
const activeFiles = computed(() => activeRoot.value === 'meta' ? metaFiles.value : outputFiles.value);
const activeLoading = computed(() => activeRoot.value === 'meta' ? metaLoading.value : outputLoading.value);
const activeError = computed(() => activeRoot.value === 'meta' ? metaError.value : outputError.value);
const activeListingAge = computed(() => activeRoot.value === 'meta' ? metaListingAge.value : outputListingAge.value);
const activeBreadcrumbs = computed(() => activeRoot.value === 'meta' ? metaBreadcrumbs.value : outputBreadcrumbs.value);

const viewerStateTitle = computed(() => {
  switch (viewerState.value) {
    case 'blocked': return 'Preview blocked';
    case 'missing': return 'File not found';
    case 'card-missing': return 'Card not found';
    case 'binary': return 'Binary preview unavailable';
    case 'too-large': return 'Preview too large';
    case 'directory': return 'Directory selected';
    case 'error': return 'Preview failed';
    default: return 'Preview unavailable';
  }
});

const viewerStateMessage = computed(() => {
  if (viewerError.value) return viewerError.value;
  switch (viewerState.value) {
    case 'blocked': return 'This file cannot be previewed safely through the control room.';
    case 'missing': return 'The selected file is no longer available at this path.';
    case 'card-missing': return 'The selected record’s card is no longer available.';
    case 'binary': return 'Download or inspect this artifact through a supported non-text workflow.';
    case 'too-large': return 'The file is too large for inline preview; narrow the workflow or inspect logs/artifacts elsewhere.';
    case 'directory': return 'Select a file instead of a directory to open an inline preview.';
    case 'error': return 'The server could not load this file preview.';
    default: return 'No preview is available for this selection.';
  }
});

const viewerStateClass = computed(() => {
  return viewerState.value === 'blocked' || viewerState.value === 'error' || viewerState.value === 'missing' || viewerState.value === 'card-missing'
    ? 'viewer-state-error'
    : 'viewer-state-warning';
});

const viewerStateTone = computed<Tone>(() => {
  return viewerState.value === 'blocked' || viewerState.value === 'error' || viewerState.value === 'missing' || viewerState.value === 'card-missing'
    ? 'danger'
    : 'warning';
});

function fileIcon(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase();
  const icons: Record<string, string> = {
    json: '{}', jsonl: '{}', ndjson: '{}', md: 'MD', ts: 'TS', js: 'JS', txt: 'TX',
    yaml: 'YM', yml: 'YM', toml: 'TO', lock: 'LK', log: 'LG', csv: 'CV', html: '<>', css: '#',
    png: 'PN', jpg: 'IM', jpeg: 'IM', gif: 'IM', svg: 'SV', pdf: 'PD', zip: 'ZP', gz: 'GZ',
  };
  return icons[ext || ''] || '--';
}

function fmtSize(bytes: number): string {
  if (bytes < 1024) return bytes + 'B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + 'KB';
  return (bytes / (1024 * 1024)).toFixed(1) + 'MB';
}

function fmtDate(ts: string): string {
  return formatRecentTimestamp(ts);
}

function parentPath(path: string): string {
  const normalized = path.replace(/\/+$/, '');
  const index = normalized.lastIndexOf('/');
  return index > 0 ? normalized.slice(0, index) : normalized;
}

function rootForPath(path: string): FileRoot | null {
  if (path === '.saivage/work' || path.startsWith('.saivage/work/')) return 'output';
  if (path === '.saivage' || path.startsWith('.saivage/')) return 'meta';
  return null;
}

function canonicalPathForRoot(rootName: FileRoot, queryPath: unknown): string {
  if (typeof queryPath !== 'string' || queryPath.length === 0) return rootName === 'meta' ? '.saivage' : '.saivage/work';
  return queryPath;
}

function goToRoot(rootName: FileRoot): void {
  void router.push({ name: 'files', query: { root: rootName, path: rootName === 'meta' ? '.saivage' : '.saivage/work' } });
}

function goToPath(rootName: FileRoot, path: string): void {
  void router.push({ name: 'files', query: { root: rootName, path } });
}

function openDirectory(path: string): void {
  goToPath(activeRoot.value, path);
}

function openEntry(entry: FileEntry): void {
  if (entry.type === 'directory') {
    goToPath(activeRoot.value, entry.path);
    return;
  }
  void fileStore.fetchFileContent(entry.path);
}

async function refreshActiveRoot(): Promise<void> {
  await refetchActiveFilesView();
}

interface RouteResolution {
  readonly identity: symbol;
  promise: Promise<void>;
  active: boolean;
}

let currentRouteResolution: RouteResolution | null = null;
let unmounted = false;

async function refetchActiveFilesView(): Promise<void> {
  if (currentRouteResolution) return currentRouteResolution.promise;
  if (sourcePreview.value) {
    if (viewedFilePath.value) await fileStore.fetchFileContent(viewedFilePath.value);
    return;
  }

  const rootName = activeRoot.value;
  const routePath = canonicalPathForRoot(rootName, route.query.path);
  const directoryPath = rootName === 'meta' ? fileStore.metaPath : fileStore.outputPath;
  const previewPath = viewedFilePath.value;

  if (rootName === 'meta') await fileStore.fetchMetaFiles(directoryPath);
  else await fileStore.fetchOutputFiles(directoryPath);

  if (
    unmounted
    || currentRouteResolution
    || activeRoot.value !== rootName
    || canonicalPathForRoot(activeRoot.value, route.query.path) !== routePath
    || viewedFilePath.value !== previewPath
  ) return;

  if (previewPath) await fileStore.fetchFileContent(previewPath);
}

async function applyQueryPath(operation: RouteResolution, rootName: FileRoot, path: string, source: boolean): Promise<void> {
  const isCurrent = (): boolean => (
    !unmounted
    && operation.active
    && currentRouteResolution?.identity === operation.identity
  );
  if (source) {
    fileStore.clearViewedFile();
    await fileStore.fetchFileContent(path);
    return;
  }
  const pathRoot = rootForPath(path);
  if (pathRoot && pathRoot !== rootName) {
    if (isCurrent()) await router.push({ name: 'files', query: { root: pathRoot, path } });
    return;
  }
  const browse = rootName === 'meta' ? fileStore.navigateMeta : fileStore.navigateOutput;
  const rootPath = rootName === 'meta' ? '.saivage' : '.saivage/work';

  const browseDirectory = async (directoryPath: string): Promise<boolean> => {
    await browse(directoryPath);
    if (!isCurrent()) return false;
    return !(rootName === 'meta' ? fileStore.metaError : fileStore.outputError);
  };

  if (!isCurrent()) return;
  fileStore.clearViewedFile();
  const listedDirectory = await browseDirectory(path);
  if (!isCurrent()) return;
  if (listedDirectory || fileStore.unauthorized) return;

  const directory = parentPath(path);
  const listedParent = directory !== path ? await browseDirectory(directory) : false;
  if (!isCurrent()) return;
  if (fileStore.unauthorized) return;

  if (!listedParent) await browse(rootPath);
  if (!isCurrent()) return;
  if (fileStore.unauthorized) return;

  if (!isCurrent()) return;
  await fileStore.fetchFileContent(path);
}

let unregisterFiles: (() => void) | null = null;
onMounted(() => {
  unregisterFiles = liveSyncStore.registerResource({ resource: 'files', refetch: refetchActiveFilesView });
});

onUnmounted(() => {
  unmounted = true;
  unregisterFiles?.();
});

watch(() => [route.query.root, route.query.path, route.query.preview], async (_query, _previousQuery, onCleanup) => {
  const rootName = activeRoot.value;
  const source = sourcePreview.value;
  const path = source ? (typeof route.query.path === 'string' ? route.query.path : '') : canonicalPathForRoot(rootName, route.query.path);
  const operation = {
    identity: Symbol('files-route-resolution'),
    active: true,
    promise: Promise.resolve(),
  };
  currentRouteResolution = operation;
  const promise = applyQueryPath(operation, rootName, path, source);
  operation.promise = promise;
  onCleanup(() => { operation.active = false; if (source) fileStore.clearViewedFile(); });

  try {
    await promise;
  } finally {
    if (currentRouteResolution?.identity === operation.identity) currentRouteResolution = null;
  }
}, { immediate: true });
</script>

<style scoped>
.files-layout { height:100%; display:flex; flex-direction:column; overflow:hidden; }
.files-status-banner { margin: 12px 12px 0; }
.file-browser { flex:1; display:flex; flex-direction:column; overflow:hidden; border:0; border-bottom:1px solid var(--border); border-radius:0; }
.file-browser :deep(.ui-panel-header) { padding:8px 12px; background:var(--surface-1); border-bottom:1px solid var(--border); margin-bottom:0; }
.file-browser :deep(.ui-panel-header__meta) { margin-top:2px; }
.root-label { font-size:10px; padding:2px 4px; }
.root-switcher { display:flex; align-items:center; gap:6px; margin-left:auto; }
.root-switcher .pill, .crumb-button { cursor:pointer; padding:3px 8px; font-family:inherit; }
.refresh-button { width:28px; height:28px; display:flex; align-items:center; justify-content:center; }
.file-breadcrumbs { display:flex; align-items:center; gap:6px; padding:6px 12px; background:var(--bg); border-bottom:1px solid var(--surface-3); flex-shrink:0; overflow-x:auto; }
.loading-state,.empty-state { padding:16px; justify-content:center; text-align:center; }
.file-list { flex:1; overflow-y:auto; }
.file-entry { gap:8px; padding:6px 12px; transition:background .1s; border-bottom:1px solid var(--surface-3); }
.file-entry:hover { background:var(--surface-1); }
.file-entry.is-dir .entry-name { color:var(--accent-2); font-weight:500; }
.entry-icon { width:22px; text-align:center; flex-shrink:0; font-family:'SF Mono',monospace; color:var(--text-muted); font-size:10px; }
.entry-name { font-size:12px; color:var(--text); flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.entry-size { font-size:10px; color:var(--border-strong); font-family:'SF Mono',monospace; }
.entry-modified { font-size:10px; color:var(--border-strong); }
.file-viewer { border-top:1px solid var(--border); max-height:40%; overflow:hidden; display:flex; flex-direction:column; }
.viewer-header { padding:6px 12px; background:var(--surface-1); border-bottom:1px solid var(--border); flex-shrink:0; margin-bottom:0; }
.viewer-header :deep(.ui-panel-header__title) { font-size:11px; color:var(--accent-2); font-family:'SF Mono',monospace; }
.viewer-close-btn { width:24px; height:24px; display:flex; align-items:center; justify-content:center; }
.viewer-loading { padding:16px; justify-content:center; text-align:center; }
.viewer-state { padding: 16px; }
.viewer-content { flex:1; min-height:0; overflow:auto; padding:12px; }
.viewer-redaction-notice { margin-bottom:8px; }
</style>
