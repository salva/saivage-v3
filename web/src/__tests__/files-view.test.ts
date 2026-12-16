import { describe, it, expect, beforeEach, vi, afterEach, onTestFinished } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia, disposePinia } from 'pinia';
import { createMemoryHistory } from 'vue-router';
import { createOperatorRouter } from '../router';
import { useWorkspaceRouteStore } from '../stores/workspaceRoute';
import FilesView from '../views/FilesView.vue';
import { useFileStore } from '../stores/files';
import type { FileContent, FilesListResponse } from '../api/types';

const syncMocks = vi.hoisted(() => ({
  registerResource: vi.fn(),
  unregisterFiles: vi.fn(),
}));

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return {
    ...actual,
    listFiles: vi.fn(),
    getFileContent: vi.fn(),
  };
});

vi.mock('../stores/sync', () => ({
  useSyncStore: () => ({
    registerResource: syncMocks.registerResource,
  }),
}));

import { listFiles, getFileContent, OperatorApiError } from '../api/client';

const mockMetaRootFiles: FilesListResponse = {
  path: '.saivage',
  files: [
    { name: 'cards', path: '.saivage/cards', type: 'directory', modifiedAt: '2025-06-01T00:00:00Z' },
    { name: 'plan.json', path: '.saivage/plan.json', type: 'file', size: 2048, modifiedAt: '2025-06-01T12:00:00Z' },
  ],
};

const mockOutputRootFiles: FilesListResponse = {
  path: '.saivage/work',
  files: [
    { name: 'logs', path: '.saivage/work/logs', type: 'directory', modifiedAt: '2025-06-01T00:00:00Z' },
    { name: 'output.txt', path: '.saivage/work/output.txt', type: 'file', size: 8192, modifiedAt: '2025-06-01T12:00:00Z' },
  ],
};

const jsonContent: FileContent = {
  path: '.saivage/plan.json',
  size: 2048,
  contentType: 'application/json',
  content: '{"version":3,"project":"saivage-v3"}',
  redacted: false,
  sensitivity: 'normal',
};

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function mountFilesView(opts?: {
  initialRoute?: string;
  listFilesImpl?: (path?: string) => Promise<FilesListResponse>;
  configureStore?: (store: ReturnType<typeof useFileStore>) => void;
  errorHandler?: (error: unknown) => void;
}) {
  vi.mocked(listFiles).mockImplementation(opts?.listFilesImpl ?? (async (path?: string) => {
    if (path === '.saivage/work') return mockOutputRootFiles;
    if (path === '.saivage') return mockMetaRootFiles;
    if (path === '.saivage/work/logs') return { path: '.saivage/work/logs', files: [] };
    return { path: path ?? '', files: [] };
  }));

  const pinia = createPinia();
  const fileStore = useFileStore(pinia);
  opts?.configureStore?.(fileStore);
  const router = createOperatorRouter(createMemoryHistory());
  const visits: string[] = [];
  const stopObserving = router.afterEach((to, _from, failure) => {
    if (!failure) visits.push(to.fullPath);
  });
  await router.push(opts?.initialRoute ?? '/files');
  await router.isReady();
  const readyRoute = router.currentRoute.value;
  const workspace = useWorkspaceRouteStore(pinia);
  workspace.registerRouterListener(router);

  const wrapper = mount(FilesView, {
    global: { plugins: [pinia, router], config: { errorHandler: opts?.errorHandler } },
  });
  onTestFinished(() => {
    if (!wrapper.vm.$.isUnmounted) wrapper.unmount();
    stopObserving();
    disposePinia(pinia);
  });
  await flushPromises();
  return { wrapper, router, fileStore, readyRoute, workspace, visits };
}

describe('FilesView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    syncMocks.registerResource.mockReturnValue(syncMocks.unregisterFiles);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('deep-previews current observed source without reading or relabeling either listing root', async () => {
    vi.mocked(getFileContent).mockResolvedValue({...jsonContent,path:'docs/guide.md',contentType:'text/plain',content:'Current source bytes'});
    const {wrapper,fileStore,router}=await mountFilesView({initialRoute:'/files?preview=source&path=docs%2Fguide.md'});
    expect(wrapper.get('[data-testid="files-source-preview"]').text()).toContain('Current source preview');
    expect(wrapper.text()).toContain('not the indexed observation');
    expect(wrapper.find('[data-testid="files-canonical-panel"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="files-viewer"]').text()).toContain('Current source bytes');
    expect(listFiles).not.toHaveBeenCalled();
    expect(fileStore.metaPath).toBe('.saivage');expect(fileStore.outputPath).toBe('.saivage/work');
    const refetch=syncMocks.registerResource.mock.calls[0]![0].refetch as ()=>Promise<void>;
    await refetch();expect(getFileContent).toHaveBeenCalledTimes(2);expect(listFiles).not.toHaveBeenCalled();
    await router.push('/files?root=output');await flushPromises();
    expect(wrapper.get('[data-testid="files-canonical-panel"]').text()).toContain('Output');
    expect(listFiles).toHaveBeenCalledWith('.saivage/work',expect.any(AbortSignal));
    expect(fileStore.viewedFilePath).toBe('');
    wrapper.unmount();fileStore.$dispose();
  });

  it.each([
    [403,'blocked','Preview blocked'],[404,'File not found','File not found'],
    [413,'too large','Preview too large'],[415,'binary','Binary preview unavailable'],
    [401,'Unauthorized','Preview unavailable'],
  ] as const)('retains typed source-preview failure at HTTP %s without listing fallback',async(status,error,title)=>{
    vi.mocked(getFileContent).mockRejectedValue(new OperatorApiError('files.content',status,{error,path:'docs/guide.md'}));
    const {wrapper,fileStore}=await mountFilesView({initialRoute:'/files?preview=source&path=docs%2Fguide.md'});
    if(status===401)expect(wrapper.get('[data-testid="files-status-banner"]').text()).toContain('not authorized');
    else expect(wrapper.get('.viewer-state').text()).toContain(title);
    expect(listFiles).not.toHaveBeenCalled();
    wrapper.unmount();fileStore.$dispose();
  });

  it('joins pending source navigation on reconnect and cancels it on route change and unmount',async()=>{
    const pending=deferred<FileContent>();
    vi.mocked(getFileContent).mockReturnValueOnce(pending.promise);
    const {wrapper,router,fileStore}=await mountFilesView({initialRoute:'/files?preview=source&path=docs%2Fold.md'});
    const signal=vi.mocked(getFileContent).mock.calls[0]![1] as AbortSignal;
    const refetch=syncMocks.registerResource.mock.calls[0]![0].refetch as ()=>Promise<void>;
    const reconnect=refetch();expect(getFileContent).toHaveBeenCalledTimes(1);
    vi.mocked(getFileContent).mockResolvedValueOnce({...jsonContent,path:'docs/new.md',content:'new source'});
    await router.push('/files?preview=source&path=docs%2Fnew.md');await flushPromises();
    expect(signal.aborted).toBe(true);
    pending.resolve({...jsonContent,path:'docs/old.md',content:'obsolete source'});await reconnect;await flushPromises();
    expect(fileStore.viewedFilePath).toBe('docs/new.md');expect(wrapper.text()).not.toContain('obsolete source');
    const delayed=deferred<FileContent>();vi.mocked(getFileContent).mockReturnValueOnce(delayed.promise);
    const refresh=refetch();await flushPromises();
    const lastSignal=vi.mocked(getFileContent).mock.calls.at(-1)![1] as AbortSignal;
    wrapper.unmount();expect(lastSignal.aborted).toBe(true);
    delayed.resolve({...jsonContent,path:'docs/new.md'});await refresh;
    expect(fileStore.viewedFilePath).toBe('');expect(listFiles).not.toHaveBeenCalled();fileStore.$dispose();
  });

  it('shows initial failure without claiming an accepted empty listing', async () => {
    const { wrapper, fileStore } = await mountFilesView({
      listFilesImpl: async () => { throw new Error('unavailable'); },
    });
    expect(wrapper.get('[data-testid="files-list-error"]').text()).toContain('Failed to list metadata files');
    expect(wrapper.find('[data-testid="files-empty"]').exists()).toBe(false);
    expect(fileStore.metaListingAge).toBe('unobserved');
    wrapper.unmount();
    fileStore.$dispose();
  });

  it('renders listing age despite a second-29 preview and an inactive-root read', async () => {
    vi.useFakeTimers();
    vi.mocked(getFileContent).mockResolvedValue(jsonContent);
    const { wrapper, fileStore } = await mountFilesView();
    await vi.advanceTimersByTimeAsync(29_000);
    await fileStore.fetchFileContent('.saivage/plan.json');
    await fileStore.fetchOutputFiles();
    await vi.advanceTimersByTimeAsync(1_000);
    await flushPromises();
    expect(wrapper.get('[data-testid="files-status-banner"]').text()).toBe('This directory listing was read at least 30 seconds ago. Refresh to read it again.');
    expect(fileStore.outputListingAge).toBe('recent');
    expect(listFiles).toHaveBeenCalledTimes(2);
    wrapper.unmount();
    fileStore.$dispose();
  });

  it('keeps delayed reconnect listing failure and preview success independent, then reverses the outcomes on Refresh', async () => {
    vi.useFakeTimers();
    vi.mocked(getFileContent).mockResolvedValue(jsonContent);
    const { wrapper, fileStore } = await mountFilesView();
    await fileStore.fetchFileContent('.saivage/plan.json');
    await vi.advanceTimersByTimeAsync(30_000);
    const listing = deferred<FilesListResponse>();
    vi.mocked(listFiles).mockReturnValueOnce(listing.promise);
    const refetch = syncMocks.registerResource.mock.calls[0]![0].refetch as () => Promise<void>;
    const refresh = refetch();
    await flushPromises();
    expect(wrapper.find('[data-testid="files-loading"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="files-status-banner"]').exists()).toBe(true);
    expect(getFileContent).toHaveBeenCalledTimes(1);
    listing.reject(new Error('directory unavailable'));
    await refresh;
    await flushPromises();
    expect(getFileContent).toHaveBeenCalledTimes(2);
    expect(wrapper.get('code').text()).toContain('saivage-v3');
    expect(wrapper.get('[data-testid="files-list-error"]').text()).toContain('Failed to list metadata files');
    expect(wrapper.find('[data-testid="files-status-banner"]').exists()).toBe(true);
    expect(wrapper.findAll('.file-entry')).toHaveLength(2);

    vi.mocked(listFiles).mockResolvedValueOnce(mockMetaRootFiles);
    vi.mocked(getFileContent).mockRejectedValueOnce(new OperatorApiError('files.content', 404, { error: 'File not found', path: '.saivage/plan.json' }));
    await wrapper.get('[data-testid="files-refresh"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="files-list-error"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="files-status-banner"]').exists()).toBe(false);
    expect(wrapper.get('.viewer-state').text()).toContain('File not found');
    wrapper.unmount();
    fileStore.$dispose();
  });

  it.each(['selection', 'root', 'unmount'])('does not revive a preview after %s changes during delayed reconnect', async (change) => {
    vi.mocked(getFileContent).mockResolvedValue(jsonContent);
    const { wrapper, fileStore, router } = await mountFilesView();
    await fileStore.fetchFileContent('.saivage/plan.json');
    const listing = deferred<FilesListResponse>();
    vi.mocked(listFiles).mockReturnValueOnce(listing.promise);
    const refetch = syncMocks.registerResource.mock.calls[0]![0].refetch as () => Promise<void>;
    const refresh = refetch();
    await flushPromises();
    vi.mocked(getFileContent).mockClear();
    if (change === 'selection') await fileStore.fetchFileContent('.saivage/new.json');
    else if (change === 'root') {
      await router.push('/files?root=output');
      await flushPromises();
    } else wrapper.unmount();
    vi.mocked(getFileContent).mockClear();
    listing.resolve(mockMetaRootFiles);
    await refresh;
    await flushPromises();
    expect(getFileContent).not.toHaveBeenCalled();
    if (change === 'selection') expect(fileStore.viewedFilePath).toBe('.saivage/new.json');
    if (change === 'root') expect(wrapper.find('[data-testid="files-viewer"]').exists()).toBe(false);
    if (change !== 'unmount') wrapper.unmount();
    fileStore.$dispose();
  });

  it.each(['', '?v=2'])('renders virtual card documents (%s) without a masking notice', async (selector) => {
    const cardPath = '.saivage/cards/card-a/card.json';
    const path = `${cardPath}${selector}`;
    const card = { lifecycle: { status: 'blocked' }, title: 'api_key: ordinary-card-canary' };
    const content = JSON.stringify(selector
      ? { card, card_id: 'card-a', change: null, entry_id: '00000000-0000-4000-8000-000000000001', format_version: 8, kind: 'card-version', published_at: '2026-09-21T00:00:00.000Z', version: 2 }
      : { card, card_id: 'card-a', head_id: '00000000-0000-4000-8000-000000000002', history_version: 2, kind: 'card-current', updated_at: '2026-09-21T00:00:00.000Z', version_seq: 4 }, null, 2);
    const size = new TextEncoder().encode(content).length;
    vi.mocked(getFileContent).mockResolvedValue({
      path, size, contentType: 'application/json', content, redacted: false, sensitivity: 'virtual-card',
    });
    const { wrapper } = await mountFilesView({
      initialRoute: `/files?root=meta&path=${encodeURIComponent(path)}`,
      listFilesImpl: async (requested) => {
        if (requested === path || requested === cardPath) throw new OperatorApiError('files.list', 400, { error: 'ValidationError', message: 'Path is not a directory', issues: [] });
        return requested === '.saivage/cards/card-a'
          ? { path: requested, files: [{ name: 'card.json', path, type: 'file', size: 128, modifiedAt: '2026-09-21T00:00:00.000Z' }] }
          : { path: requested ?? '', files: [] };
      },
    });
    expect(wrapper.get('code').element.textContent).toBe(content);
    expect(wrapper.find('.viewer-redaction-notice').exists()).toBe(false);
    expect(wrapper.text()).not.toMatch(/refusal badge|policy evidence|evidence browser/i);
    wrapper.unmount();
  });

  it.each([
    'record:///status.md?card=card-b',
    'record:///status.md?card=card-b&v=7',
    '.saivage/cards/project/children/b/status.md',
  ])('keeps exact admitted record text and no masking notice for %s', async (path) => {
    const content = 'api_key: ordinary-record-canary Ω';
    const size = new TextEncoder().encode(content).length;
    const response = { path, size, contentType: 'text/markdown', content, redacted: false, sensitivity: 'normal' } as const;
    vi.mocked(getFileContent).mockResolvedValue(response);
    const { wrapper, fileStore } = await mountFilesView();
    await fileStore.fetchFileContent(path);
    await flushPromises();
    expect(fileStore.viewedFile).toEqual(response);
    expect(wrapper.get('[data-testid="files-viewer"]').text()).toContain(content);
    expect(wrapper.find('.viewer-redaction-notice').exists()).toBe(false);
    wrapper.unmount();
  });

  it('renders both Metadata and Output panels', async () => {
    const { wrapper } = await mountFilesView();
    expect(wrapper.find('[data-testid="route-files"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="files-canonical-panel"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="route-files"]').text()).toContain('Metadata');
  });

  it.each(['', '&v=7'])('presents Card not found for record preview selector %s without losing the listing', async (selector) => {
    const path = `record:///status.md?card=card-b${selector}`;
    vi.mocked(getFileContent).mockRejectedValueOnce(new OperatorApiError('files.content', 404, {
      error: 'workspace_card_not_found', path, card_id: 'card-b',
    }));
    const { wrapper, fileStore } = await mountFilesView();
    await fileStore.fetchFileContent(path);
    await flushPromises();
    expect(wrapper.text()).toContain('Card not found');
    expect(wrapper.text()).not.toContain('workspace_card_not_found');
    expect(fileStore.viewerState).toBe('card-missing');
    expect(fileStore.viewedFilePath).toBe(path);
    expect(fileStore.metaFiles).toEqual(mockMetaRootFiles.files);
    wrapper.unmount();
  });

  it.each([
    { root: 'meta', path: '.saivage', hiddenPath: '.saivage/work' },
    { root: 'output', path: '.saivage/work', hiddenPath: '.saivage' },
  ])('refetches only the $root root selected when the callback is invoked', async ({ root, path, hiddenPath }) => {
    const initialRoot = root === 'meta' ? 'output' : 'meta';
    const initialPath = initialRoot === 'meta' ? '.saivage' : '.saivage/work';
    const { wrapper, router } = await mountFilesView({
      initialRoute: `/files?root=${initialRoot}&path=${encodeURIComponent(initialPath)}`,
    });
    const refetch = syncMocks.registerResource.mock.calls[0]![0].refetch as () => Promise<void>;

    vi.mocked(listFiles).mockClear();
    await router.push({ name: 'files', query: { root, path } });
    await flushPromises();
    vi.mocked(listFiles).mockClear();

    await refetch();

    expect(listFiles).toHaveBeenCalledWith(path, expect.any(AbortSignal));
    expect(vi.mocked(listFiles).mock.calls.map(([calledPath]) => calledPath)).not.toContain(hiddenPath);
    wrapper.unmount();
  });

  it('refetches the represented parent and preview on reconnect from a direct deep-file route', async () => {
    const filePath = '.saivage/logs/app.jsonl';
    const parentPath = '.saivage/logs';
    vi.mocked(getFileContent).mockResolvedValue({
      path: filePath,
      size: 128,
      contentType: 'application/x-ndjson',
      content: '{"message":"ready"}\n',
      redacted: false,
      sensitivity: 'normal',
    });
    const { wrapper } = await mountFilesView({
      initialRoute: `/files?root=meta&path=${encodeURIComponent(filePath)}`,
      listFilesImpl: async (path?: string) => {
        if (path === filePath) {
          throw new OperatorApiError('files.list', 400, { error: 'ValidationError', message: 'Path is not a directory', issues: [] });
        }
        if (path === parentPath) {
          return {
            path: parentPath,
            files: [{ name: 'app.jsonl', path: filePath, type: 'file', size: 128, modifiedAt: '2025-06-01T12:00:00Z' }],
          };
        }
        if (path === '.saivage/work') return mockOutputRootFiles;
        return { path: path ?? '', files: [] };
      },
    });
    const refetch = syncMocks.registerResource.mock.calls[0]![0].refetch as () => Promise<void>;

    vi.mocked(listFiles).mockClear();
    vi.mocked(getFileContent).mockClear();
    await refetch();

    expect(listFiles).toHaveBeenCalledWith(parentPath, expect.any(AbortSignal));
    expect(getFileContent).toHaveBeenCalledWith(filePath, expect.any(AbortSignal));
    expect(vi.mocked(listFiles).mock.calls.map(([calledPath]) => calledPath)).not.toContain('.saivage/work');
    expect(vi.mocked(listFiles).mock.calls.map(([calledPath]) => calledPath)).not.toContain(filePath);
    expect(wrapper.find('.json-text').exists()).toBe(false);
    expect(wrapper.find('code').element.textContent).toBe('{"message":"ready"}\n');
    wrapper.unmount();
  });

  it('keeps a pending deep-file route authoritative when connected registration refetches', async () => {
    const filePath = '.saivage/logs/app.jsonl';
    const parentPath = '.saivage/logs';
    const firstDirectoryRequest = deferred<FilesListResponse>();
    vi.mocked(getFileContent).mockResolvedValue({
      path: filePath,
      size: 128,
      contentType: 'application/x-ndjson',
      content: '{"message":"ready"}\n',
      redacted: false,
      sensitivity: 'normal',
    });

    const { wrapper } = await mountFilesView({
      initialRoute: `/files?root=meta&path=${encodeURIComponent(filePath)}`,
      listFilesImpl: async (path?: string) => {
        if (path === filePath) return firstDirectoryRequest.promise;
        if (path === parentPath) {
          return {
            path: parentPath,
            files: [{ name: 'app.jsonl', path: filePath, type: 'file', size: 128, modifiedAt: '2025-06-01T12:00:00Z' }],
          };
        }
        if (path === '.saivage') return mockMetaRootFiles;
        return { path: path ?? '', files: [] };
      },
    });
    const firstSignal = vi.mocked(listFiles).mock.calls[0]![1] as AbortSignal;
    const connectedRefetch = syncMocks.registerResource.mock.calls[0]![0].refetch as () => Promise<void>;

    const refetchPromise = connectedRefetch();
    await flushPromises();
    firstDirectoryRequest.reject(new OperatorApiError('files.list', 400, {
      error: 'ValidationError',
      message: 'Path is not a directory',
      issues: [],
    }));
    await refetchPromise;
    await flushPromises();

    expect.soft(firstSignal.aborted).toBe(false);
    expect.soft(vi.mocked(listFiles).mock.calls.map(([path]) => path)).toEqual([filePath, parentPath]);
    expect.soft(getFileContent).toHaveBeenCalledOnce();
    expect.soft(getFileContent).toHaveBeenCalledWith(filePath, expect.any(AbortSignal));
    expect.soft(wrapper.find('[data-testid="files-viewer"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('joins the returning A route through its preview after obsolete A and B listings settle', async () => {
    const parent = '.saivage/cards';
    const a = `${parent}/brief.json`;
    const b = '.saivage/logs';
    const route = (path: string) => `/files?root=meta&path=${encodeURIComponent(path)}`;
    const firstParent = deferred<FilesListResponse>();
    const middle = deferred<FilesListResponse>();
    const currentParent = deferred<FilesListResponse>();
    const preview = deferred<FileContent>();
    const winningContent = { ...jsonContent, path: a };
    const refreshedContent = { ...winningContent, content: '{"refreshed":true}' };
    vi.mocked(getFileContent).mockReturnValueOnce(preview.promise).mockResolvedValueOnce(refreshedContent);
    const parents = [firstParent.promise, currentParent.promise];
    const { router, fileStore } = await mountFilesView({
      initialRoute: route(a),
      listFilesImpl: async path => {
        if (path === a) throw new OperatorApiError('files.list', 400, { error: 'Not a directory', path });
        if (path === b) return middle.promise;
        if (path === parent) return parents.shift() ?? { path, files: [] };
        return mockMetaRootFiles;
      },
    });
    const listings = () => vi.mocked(listFiles).mock.calls.map(([path]) => path);
    expect(listings()).toEqual([a, parent]);
    await router.push(route(b));
    await flushPromises();
    expect(listings()).toEqual([a, parent, b]);
    await router.push(route(a));
    await flushPromises();
    const expected = [a, parent, b, a, parent];
    expect(listings()).toEqual(expected);
    const currentSignal = vi.mocked(listFiles).mock.calls[4]![1]!;

    firstParent.resolve({ path: parent, files: [] });
    middle.reject(new OperatorApiError('files.list', 401, { error: 'Unauthorized', statusCode: 401 }));
    await flushPromises();
    expect(fileStore.metaPath).toBe('.saivage');
    expect(fileStore.metaLoading).toBe(true);
    expect(fileStore.unauthorized).toBe(false);
    expect(listings()).toEqual(expected);
    expect(getFileContent).not.toHaveBeenCalled();

    const refetch = syncMocks.registerResource.mock.calls[0]![0].refetch as () => Promise<void>;
    const joined = vi.fn();
    const flight = refetch().then(joined);
    await flushPromises();
    expect(joined).not.toHaveBeenCalled();
    expect(listings()).toEqual(expected);
    expect(currentSignal.aborted).toBe(false);
    currentParent.resolve({ path: parent, files: [] });
    await flushPromises();
    expect(fileStore.metaPath).toBe(parent);
    expect(getFileContent).toHaveBeenCalledOnce();
    expect(getFileContent).toHaveBeenCalledWith(a, expect.any(AbortSignal));
    expect(joined).not.toHaveBeenCalled();
    preview.resolve(winningContent);
    await flight;
    expect(fileStore.viewedFile).toEqual(winningContent);

    await refetch();
    expect(listings()).toEqual([...expected, parent]);
    expect(vi.mocked(getFileContent).mock.calls.map(([path]) => path)).toEqual([a, a]);
    expect(fileStore.viewedFile).toEqual(refreshedContent);
  });

  it('lists a clicked directory exactly once through route navigation', async () => {
    const { wrapper, router } = await mountFilesView();
    const push = vi.spyOn(router, 'push');
    vi.mocked(listFiles).mockClear();

    await wrapper.findAll('.file-list')[0].findAll('.file-entry')[0].trigger('click');
    await flushPromises();

    const targetCalls = vi.mocked(listFiles).mock.calls.filter(([path]) => path === '.saivage/cards');
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith({ name: 'files', query: { root: 'meta', path: '.saivage/cards' } });
    expect(targetCalls).toHaveLength(1);
    expect((targetCalls[0]![1] as AbortSignal).aborted).toBe(false);
    wrapper.unmount();
  });

  it('stops a superseded initial file sequence before its parent fallback and preview', async () => {
    const oldFilePath = '.saivage/logs/old.jsonl';
    const oldDirectoryRequest = deferred<FilesListResponse>();
    vi.mocked(getFileContent).mockResolvedValue(jsonContent);
    const { wrapper, router } = await mountFilesView({
      initialRoute: `/files?root=meta&path=${encodeURIComponent(oldFilePath)}`,
      listFilesImpl: async (path?: string) => {
        if (path === oldFilePath) return oldDirectoryRequest.promise;
        if (path === '.saivage/cards') return { path: '.saivage/cards', files: [] };
        return { path: path ?? '', files: [] };
      },
    });
    const oldSignal = vi.mocked(listFiles).mock.calls[0]![1] as AbortSignal;

    await router.push({ name: 'files', query: { root: 'meta', path: '.saivage/cards' } });
    await flushPromises();
    oldDirectoryRequest.reject(new OperatorApiError('files.list', 400, {
      error: 'ValidationError',
      message: 'Path is not a directory',
      issues: [],
    }));
    await flushPromises();

    expect(oldSignal.aborted).toBe(true);
    expect(vi.mocked(listFiles).mock.calls.map(([path]) => path)).toEqual([oldFilePath, '.saivage/cards']);
    expect(getFileContent).not.toHaveBeenCalled();
    expect(wrapper.find('[data-testid="files-viewer"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('stops an unmounted initial file sequence before its parent fallback and preview', async () => {
    const filePath = '.saivage/logs/old.jsonl';
    const directoryRequest = deferred<FilesListResponse>();
    const { wrapper } = await mountFilesView({
      initialRoute: `/files?root=meta&path=${encodeURIComponent(filePath)}`,
      listFilesImpl: async (path?: string) => {
        if (path === filePath) return directoryRequest.promise;
        return { path: path ?? '', files: [] };
      },
    });

    wrapper.unmount();
    directoryRequest.reject(new OperatorApiError('files.list', 400, {
      error: 'ValidationError',
      message: 'Path is not a directory',
      issues: [],
    }));
    await flushPromises();

    expect(vi.mocked(listFiles).mock.calls.map(([path]) => path)).toEqual([filePath]);
    expect(getFileContent).not.toHaveBeenCalled();
    expect(syncMocks.unregisterFiles).toHaveBeenCalledOnce();
  });

  it('does not launch an old preview when refetch completion follows a new route', async () => {
    const filePath = '.saivage/logs/app.jsonl';
    const parentPath = '.saivage/logs';
    const refetchDirectoryRequest = deferred<FilesListResponse>();
    const parentListing: FilesListResponse = {
      path: parentPath,
      files: [{ name: 'app.jsonl', path: filePath, type: 'file', size: 128, modifiedAt: '2025-06-01T12:00:00Z' }],
    };
    vi.mocked(getFileContent).mockResolvedValue({
      path: filePath,
      size: 128,
      contentType: 'application/x-ndjson',
      content: '{"message":"ready"}\n',
      redacted: false,
      sensitivity: 'normal',
    });
    let parentRequestCount = 0;
    const { wrapper, router } = await mountFilesView({
      initialRoute: `/files?root=meta&path=${encodeURIComponent(filePath)}`,
      listFilesImpl: async (path?: string) => {
        if (path === filePath) {
          throw new OperatorApiError('files.list', 400, { error: 'ValidationError', message: 'Path is not a directory', issues: [] });
        }
        if (path === parentPath) {
          parentRequestCount += 1;
          return parentRequestCount === 1 ? parentListing : refetchDirectoryRequest.promise;
        }
        if (path === '.saivage/cards') return { path: '.saivage/cards', files: [] };
        return { path: path ?? '', files: [] };
      },
    });
    const refetch = syncMocks.registerResource.mock.calls[0]![0].refetch as () => Promise<void>;
    vi.mocked(getFileContent).mockClear();

    const refetchPromise = refetch();
    await flushPromises();
    await router.push({ name: 'files', query: { root: 'meta', path: '.saivage/cards' } });
    await flushPromises();
    refetchDirectoryRequest.resolve(parentListing);
    await refetchPromise;
    await flushPromises();

    expect(getFileContent).not.toHaveBeenCalled();
    expect(router.currentRoute.value.query).toEqual({ root: 'meta', path: '.saivage/cards' });
    expect(wrapper.find('[data-testid="files-viewer"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('manually refreshes a settled output file through its represented parent and preview', async () => {
    const filePath = '.saivage/work/logs/output.txt';
    const parentPath = '.saivage/work/logs';
    vi.mocked(getFileContent).mockResolvedValue({
      path: filePath,
      size: 32,
      contentType: 'text/plain',
      content: 'complete',
      redacted: false,
      sensitivity: 'normal',
    });
    const { wrapper } = await mountFilesView({
      initialRoute: `/files?root=output&path=${encodeURIComponent(filePath)}`,
      listFilesImpl: async (path?: string) => {
        if (path === filePath) {
          throw new OperatorApiError('files.list', 400, { error: 'ValidationError', message: 'Path is not a directory', issues: [] });
        }
        if (path === parentPath) {
          return {
            path: parentPath,
            files: [{ name: 'output.txt', path: filePath, type: 'file', size: 32, modifiedAt: '2025-06-01T12:00:00Z' }],
          };
        }
        return { path: path ?? '', files: [] };
      },
    });
    vi.mocked(listFiles).mockClear();
    vi.mocked(getFileContent).mockClear();

    await wrapper.find('[data-testid="files-refresh"]').trigger('click');
    await flushPromises();

    expect(vi.mocked(listFiles).mock.calls.map(([path]) => path)).toEqual([parentPath]);
    expect(getFileContent).toHaveBeenCalledOnce();
    expect(getFileContent).toHaveBeenCalledWith(filePath, expect.any(AbortSignal));
    wrapper.unmount();
  });

  it('reports unexpected browse rejection to Vue without compensating root browse or file fetch', async () => {
    const failure = new Error('unexpected browse rejection');
    const errors: unknown[] = [];
    const { wrapper } = await mountFilesView({
      initialRoute: `/files?root=meta&path=${encodeURIComponent('.saivage/logs/app.jsonl')}`,
      configureStore: (store) => { vi.spyOn(store, 'navigateMeta').mockRejectedValueOnce(failure); },
      errorHandler: (error) => { errors.push(error); },
    });

    expect(errors).toEqual([failure]);
    expect(listFiles).not.toHaveBeenCalled();
    expect(getFileContent).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it.each(['browser', 'workspace'])('restores Metadata with one %s Back after clicking work', async (back) => {
    const meta = '/files?root=meta&path=.saivage';
    const output = '/files?root=output&path=.saivage/work';
    const { wrapper, router, workspace, visits, fileStore } = await mountFilesView({
      initialRoute: meta,
      listFilesImpl: async (path) => {
        if (path === '.saivage/work') return mockOutputRootFiles;
        if (path !== '.saivage') throw new Error(`Unexpected listing: ${path}`);
        return {
          path,
          files: [
            ...mockMetaRootFiles.files,
            { name: 'work', path: '.saivage/work', type: 'directory', modifiedAt: '2025-06-01T00:00:00Z' },
          ],
        };
      },
    });
    const browseOutput = vi.spyOn(fileStore, 'navigateOutput');
    function expectListing(root: 'meta' | 'output') {
      const isMeta = root === 'meta';
      const path = isMeta ? '.saivage' : '.saivage/work';
      expect(router.currentRoute.value.fullPath).toBe(isMeta ? meta : output);
      expect(workspace.current).toEqual({
        view: 'files', routeName: 'files', entityId: path, refinement: { root, path },
      });
      expect(wrapper.get('.pill[aria-pressed="true"]').text()).toBe(isMeta ? 'Metadata' : 'Output');
      expect(wrapper.findAll('.entry-name').map(entry => entry.text())).toEqual(
        isMeta ? ['cards', 'plan.json', 'work'] : ['logs', 'output.txt'],
      );
    }

    expectListing('meta');
    const work = wrapper.findAll('.file-entry').find(row => row.get('.entry-name').text() === 'work');
    await work!.trigger('click');
    await flushPromises();
    expect.soft(visits).toEqual([meta, output]);
    expectListing('output');
    expect(browseOutput).toHaveBeenCalledOnce();
    expect(browseOutput).toHaveBeenCalledWith('.saivage/work');
    expect(vi.mocked(listFiles).mock.calls.map(([path]) => path)).toEqual(['.saivage', '.saivage/work']);

    if (back === 'browser') router.back();
    else workspace.apply({ intent: 'navigate_back' });
    await flushPromises();
    expect(visits).toEqual([meta, output, meta]);
    expectListing('meta');

    if (back === 'browser') {
      router.forward();
      await flushPromises();
      expect(visits).toEqual([meta, output, meta, output]);
      expectListing('output');
      expect(browseOutput).toHaveBeenCalledTimes(2);
      expect(vi.mocked(listFiles).mock.calls.map(([path]) => path)).toEqual([
        '.saivage', '.saivage/work', '.saivage', '.saivage/work',
      ]);
    }
  });

  it.each([
    ['/files?root=meta&path=.saivage%2Fwork', '.saivage/work'],
    ['/files?path=.saivage%2Fwork%2Flogs', '.saivage/work/logs'],
  ])('corrects %s by readiness without creating a logical Back entry', async (initialRoute, path) => {
    const { router, readyRoute, visits, workspace } = await mountFilesView({ initialRoute });
    const expected = `/files?root=output&path=${path}`;
    expect(readyRoute.fullPath).toBe(expected);
    expect(visits).toEqual([expected]);
    expect(listFiles).toHaveBeenCalledOnce();
    expect(listFiles).toHaveBeenCalledWith(path, expect.any(AbortSignal));
    const replace = vi.spyOn(router, 'replace');
    workspace.apply({ intent: 'navigate_back' });
    await flushPromises();
    expect(replace).not.toHaveBeenCalled();
    expect(visits).toEqual([expected]);
    expect(workspace.current.refinement).toEqual({ root: 'output', path });
  });

  it('corrects a same-record replace to Metadata without inserting another browser entry', async () => {
    const { router, visits, wrapper, fileStore } = await mountFilesView();
    await router.push('/files?root=output');
    await flushPromises();
    await router.replace('/files?root=output&path=.saivage%2Fworkshop');
    await flushPromises();
    const expected = ['/files', '/files?root=output', '/files?root=meta&path=.saivage/workshop'];
    expect(visits).toEqual(expected);
    expect(fileStore.metaPath).toBe('.saivage/workshop');
    expect(wrapper.get('.pill[aria-pressed="true"]').text()).toBe('Metadata');
    expect(listFiles).toHaveBeenLastCalledWith('.saivage/workshop', expect.any(AbortSignal));
    router.back();
    await flushPromises();
    expect(visits).toEqual([...expected, '/files']);
    expect(router.currentRoute.value.fullPath).toBe('/files');
    expect(wrapper.get('.file-list').text()).toContain('plan.json');
  });

  it.each(['#', '?', '+', '%23'])('preserves literal filename data %s through correction and preview', async (literal) => {
    const parent = '.saivage/work/logs';
    const name = `result${literal}.json`;
    const path = `${parent}/${name}`;
    vi.mocked(getFileContent).mockResolvedValue({ ...jsonContent, path });
    const { readyRoute, visits, fileStore } = await mountFilesView({
      initialRoute: `/files?root=meta&path=${encodeURIComponent(path)}`,
      listFilesImpl: async (requested) => {
        if (requested === path) {
          throw new OperatorApiError('files.list', 400, { error: 'ValidationError', message: 'Path is not a directory', issues: [] });
        }
        return { path: parent, files: [{ name, path, type: 'file', size: 2048, modifiedAt: '2025-06-01T12:00:00Z' }] };
      },
    });
    expect(readyRoute.query).toEqual({ root: 'output', path });
    expect(readyRoute.hash).toBe('');
    expect(visits).toEqual([readyRoute.fullPath]);
    expect(vi.mocked(listFiles).mock.calls.map(([requested]) => requested)).toEqual([path, parent]);
    expect(getFileContent).toHaveBeenCalledOnce();
    expect(getFileContent).toHaveBeenCalledWith(path, expect.any(AbortSignal));
    expect(fileStore.viewedFilePath).toBe(path);
  });

  it('keeps a conflicting work source preview unchanged and reads only content', async () => {
    const path = '.saivage/work/output.txt';
    const initialRoute = `/files?root=meta&preview=source&path=${encodeURIComponent(path)}#source`;
    vi.mocked(getFileContent).mockResolvedValue({ ...jsonContent, path });
    const { readyRoute, visits, wrapper } = await mountFilesView({ initialRoute });
    expect(readyRoute.query).toEqual({ root: 'meta', preview: 'source', path });
    expect(visits).toEqual([initialRoute]);
    expect(wrapper.find('[data-testid="files-source-preview"]').exists()).toBe(true);
    expect(listFiles).not.toHaveBeenCalled();
    expect(getFileContent).toHaveBeenCalledOnce();
    expect(getFileContent).toHaveBeenCalledWith(path, expect.any(AbortSignal));
  });

  it.each([
    ['/files', 'Metadata', '.saivage'],
    ['/files?root=output', 'Output', '.saivage/work'],
    ['/files?root=output&path=', 'Output', '.saivage/work'],
    ['/files?path', 'Metadata', '.saivage'],
    ['/files?path=.saivage/work&path=.saivage/cards', 'Metadata', '.saivage'],
    ['/files?path=.saivage/logs&extra=keep#here', 'Metadata', '.saivage/logs'],
    ['/files?root=output&root=meta&path=.saivage', 'Metadata', '.saivage'],
    ['/files?root=output&path=record%3A%2F%2F%2Fstatus.md&extra=keep#here', 'Output', 'record:///status.md'],
  ])('leaves %s unchanged and uses its effective listing root', async (initialRoute, root, path) => {
    const { wrapper, visits, readyRoute } = await mountFilesView({ initialRoute });
    expect(readyRoute.fullPath).toBe(initialRoute);
    expect(visits).toEqual([initialRoute]);
    expect(wrapper.get('.pill[aria-pressed="true"]').text()).toBe(root);
    expect(listFiles).toHaveBeenCalledOnce();
    expect(listFiles).toHaveBeenCalledWith(path, expect.any(AbortSignal));
  });

  it('shows viewer state when file preview is blocked', async () => {
    vi.mocked(getFileContent).mockRejectedValue(new OperatorApiError('files.content', 403, { error: 'Protected content — access denied' }));
    const { wrapper } = await mountFilesView();

    await wrapper.findAll('.file-list')[0].findAll('.file-entry')[1].trigger('click');
    await flushPromises();

    expect(wrapper.find('.viewer-state').exists()).toBe(true);
    expect(wrapper.find('.viewer-state').text()).toContain('Preview blocked');
    expect(wrapper.find('.viewer-state').text()).toContain('Protected content — access denied');
  });

  it('shows viewer state when file is missing', async () => {
    vi.mocked(getFileContent).mockRejectedValue(new OperatorApiError('files.content', 404, { error: 'File not found at path', path: 'missing' }));
    const { wrapper } = await mountFilesView();

    await wrapper.findAll('.file-list')[0].findAll('.file-entry')[1].trigger('click');
    await flushPromises();

    expect(wrapper.find('.viewer-state').text()).toContain('File not found');
    expect(wrapper.find('.viewer-state').text()).toContain('File not found at path');
  });

  it('shows unauthorized banner when listing files is rejected with 401', async () => {
    const { wrapper } = await mountFilesView({
      listFilesImpl: async () => {
        throw new OperatorApiError('files.list', 401, { error: 'Unauthorized', statusCode: 401 });
      },
    });

    expect(wrapper.find('[data-testid="files-status-banner"]').text())
      .toContain('this browser is not authorized for the operator API');
    expect(wrapper.text()).toContain('Public docs at /docs/ remain available');
  });

  it('shows JSON content viewer rendering on success', async () => {
    vi.mocked(getFileContent).mockResolvedValue(jsonContent);
    const { wrapper } = await mountFilesView();

    await wrapper.findAll('.file-list')[0].findAll('.file-entry')[1].trigger('click');
    await flushPromises();

    expect(wrapper.find('.code-block').exists()).toBe(true);
  });

  it('displays and copies exact received JSON without reserializing or interpreting markup', async () => {
    const content = ' \r\n{\t"dup":1,"dup":900719925474099312345, "token":"ordinary-work-canary", "markup":"</code><img src=x onerror=alert(1)>&", "escaped":"\\u0041", "n":-0.00e+2}\n\t';
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const path = '.saivage/work/output.json';
    const response = { path, size: new TextEncoder().encode(content).length, contentType: 'application/json', content, redacted: false, sensitivity: 'normal' } as const;
    vi.mocked(getFileContent).mockResolvedValue(response);
    const { wrapper, fileStore } = await mountFilesView();
    await fileStore.fetchFileContent(path);
    await flushPromises();
    expect(wrapper.find('code').element.textContent).toBe(content);
    expect(wrapper.find('.json-token-key').exists()).toBe(true);
    expect(wrapper.find('img').exists()).toBe(false);
    expect(fileStore.viewedFile).toEqual(response);
    expect(wrapper.find('.viewer-redaction-notice').exists()).toBe(false);
    await wrapper.find('.code-block__copy').trigger('click');
    expect(writeText).toHaveBeenCalledWith(content);
    wrapper.unmount();
  });

  it.each(['.saivage/saivage.yaml', '.saivage/work/selected-config-alias.yaml'])('shows the projection policy for the selected config at %s', async (path) => {
    const response = {
      path,
      size: 100,
      contentType: 'application/yaml',
      content: 'apiKey: "[REDACTED]"',
      redacted: true,
      sensitivity: 'sensitive-redacted',
    } as const;
    vi.mocked(getFileContent).mockResolvedValue(response);
    const { wrapper, fileStore } = await mountFilesView();
    await fileStore.fetchFileContent(path);
    await flushPromises();

    expect(fileStore.viewedFile).toEqual(response);
    expect(wrapper.get('code').element.textContent).toBe(response.content);
    expect(wrapper.get('.viewer-redaction-notice').text()).toBe('This effective configuration view masks configured secret fields.');
    wrapper.unmount();
  });

  it('clears the active preview when navigating to another folder and renders jsonl/ndjson with JSON icons', async () => {
    vi.mocked(getFileContent).mockResolvedValue(jsonContent);
    const { wrapper } = await mountFilesView({
      listFilesImpl: async (path?: string) => {
        if (path === '.saivage') {
          return {
            path: '.saivage',
            files: [
              { name: 'logs', path: '.saivage/logs', type: 'directory', modifiedAt: '2025-06-01T00:00:00Z' },
              { name: 'plan.json', path: '.saivage/plan.json', type: 'file', size: 2048, modifiedAt: '2025-06-01T12:00:00Z' },
            ],
          };
        }
        if (path === '.saivage/logs') {
          return {
            path: '.saivage/logs',
            files: [
              { name: 'app.jsonl', path: '.saivage/logs/app.jsonl', type: 'file', size: 128, modifiedAt: '2025-06-01T12:00:00Z' },
              { name: 'records.ndjson', path: '.saivage/logs/records.ndjson', type: 'file', size: 128, modifiedAt: '2025-06-01T12:00:00Z' },
            ],
          };
        }
        if (path === '.saivage/work') return mockOutputRootFiles;
        return { path: path ?? '', files: [] };
      },
    });

    await wrapper.findAll('.file-list')[0].findAll('.file-entry')[1].trigger('click');
    await flushPromises();
    expect(wrapper.find('.code-block').exists()).toBe(true);

    await wrapper.findAll('.file-list')[0].findAll('.file-entry')[0].trigger('click');
    await flushPromises();

    expect(wrapper.find('.file-viewer').exists()).toBe(false);
    const icons = wrapper.findAll('.file-list')[0].findAll('.entry-icon').map((icon) => icon.text());
    expect(icons).toEqual(['{}', '{}']);
  });
});
