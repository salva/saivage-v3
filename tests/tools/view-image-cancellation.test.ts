import { afterEach, expect, it, jest } from '@jest/globals';
import { TEST_SELECTED_CONFIG_PATH } from '../helpers/workspace-selected-config.js';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import type { LlmToolInvocationContext } from '../../src/runtime/runtime-api.js';
import type { normalizeWorkspaceImage as Normalize } from '../../src/tools/image-decode.js';
import type { CardService } from '../../src/cards/store-api.js';
import { conversationImageFile } from '../../src/persistence/layout.js';

// Exercise the retained asynchronous conversion seam, not a production test port.
const normalize = jest.fn<typeof Normalize>();
jest.unstable_mockModule('../../src/tools/image-decode.js', () => ({ normalizeWorkspaceImage: normalize, normalizeImage: jest.fn() }));
const { workspaceToolBinders, globalWorkspaceObservationToolBinders } = await import('../../src/tools/workspace-provider.js');
const { ImageInputError } = await import('../../src/tools/image-input-error.js');
const { testWorkspaceAuthority } = await import('../helpers/capability-grants.js');
const roots: string[] = [];
afterEach(() => {
  normalize.mockReset();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

it.each(['agent:executor:project', 'agent:analyst:global'] as const)(
  'retains exact %s cancellation reason after pending normalization succeeds or fails recognizably',
  async (sessionId) => {
    for (const failure of [false, true]) {
      const root = mkdtempSync(join(tmpdir(), 'view-image-cancellation-'));
      roots.push(root);
      writeFileSync(join(root, 'screen.png'), 'decoder-owned input');
      let resolve!: (value: Awaited<ReturnType<typeof Normalize>>) => void;
      let reject!: (reason: unknown) => void;
      let entered!: () => void;
      const started = new Promise<void>((done) => { entered = done; });
      normalize.mockImplementationOnce(() => new Promise((done, fail) => {
        resolve = done; reject = fail; entered();
      }));
      const binders = sessionId === 'agent:analyst:global' ? globalWorkspaceObservationToolBinders : workspaceToolBinders;
      const global = sessionId === 'agent:analyst:global';
      const tool = binders.find((binder) => binder.name === 'view_image')!.bind({ projectRoot: root, selectedConfigPath: TEST_SELECTED_CONFIG_PATH, agentName: global ? 'analyst' : 'executor', ...(global ? {} : { cardId: 'project' }), authority: testWorkspaceAuthority(global ? null : 'project'), store: {} as CardService });
      const controller = new AbortController();
      const reason = new Error('exact invocation cancellation');
      const operation = tool.executor({ path: 'screen.png' }, controller.signal, { sessionId } as unknown as LlmToolInvocationContext);
      await started;
      controller.abort(reason);
      if (failure) reject(new ImageInputError('recognized decoder failure'));
      else resolve({ bytes: Buffer.from('must not be published'), data: {
        source_path: 'screen.png', source_dimensions: { width: 1, height: 1 },
        oriented_dimensions: { width: 1, height: 1 }, sent_dimensions: { width: 1, height: 1 },
        orientation_applied: false, resized: false, scale: { x: 1, y: 1 }, max_dimension: 1600,
      } });
      await expect(operation).rejects.toBe(reason);
      expect(existsSync(dirname(conversationImageFile(root, sessionId, '11111111-1111-4111-8111-111111111111')))).toBe(false);
    }
  },
);
