import { afterEach, describe, expect, it } from '@jest/globals';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { normalizeWorkspaceImage } from '../../src/tools/image-decode.js';
import { readWorkspaceImageSource } from '../../src/tools/project-file-tools.js';
import { testWorkspaceAuthority } from '../helpers/capability-grants.js';
import { workspaceToolBinders, globalWorkspaceObservationToolBinders } from '../../src/tools/workspace-provider.js';
import { materializeConversationImage, publishConversationImage } from '../../src/persistence/session-api.js';
import { conversationImageFile } from '../../src/persistence/layout.js';
import { settleToolActionOutcome } from '../../src/contracts/index.js';
import { settleToolExecutionForLlm } from '../../src/tools/invocation.js';
import { testLlmToolInvocationContext } from '../helpers/llm-test-helpers.js';
import { MAX_IMAGE_SOURCE_BYTES, ToolResultSchema, assertViewImageResult, rasterReservation, imageAccountingBytes, imageEstimatedTokens, viewImageInputSchema } from '../../src/contracts/index.js';
import type { LlmToolInvocationContext } from '../../src/runtime/runtime-api.js';
import type { AgentName } from '../../src/schemas/index.js';
import type { CardService } from '../../src/cards/store-api.js';
import { isReadBlocked } from '../../src/workspace/index.js';
import { TEST_SELECTED_CONFIG_PATH } from '../helpers/workspace-selected-config.js';
import { replacementTempPath } from '../../src/persistence/replace-file.js';
import { buildScopedPathUrl } from '../../src/contracts/scoped-path-url.js';

const roots: string[] = [];
function root() { const path = mkdtempSync(join(tmpdir(), 'saivage-image-test-')); roots.push(path); return path; }
afterEach(() => { for (const path of roots.splice(0)) rmSync(path, { recursive: true, force: true }); });
const png = (width: number, height: number) => sharp({ create: { width, height, channels: 4, background: { r: 12, g: 23, b: 34, alpha: 0.5 } } }).png().toBuffer();

describe('explicit immutable workspace image observations', () => {
  async function assertNormalization(width: number, height: number, sentWidth: number, sentHeight: number) {
    const source = await png(width, height);
    const selected = await normalizeWorkspaceImage(source, 'project:///screen.png');
    expect(selected.data.sent_dimensions).toEqual({ width: sentWidth, height: sentHeight });
    expect(selected.data.scale).toEqual({ x: sentWidth / width, y: sentHeight / height });
    const metadata = await sharp(selected.bytes).metadata();
    expect(metadata.hasAlpha).toBe(true);
    expect(metadata.exif).toBeUndefined();
    expect(metadata.icc).toBeUndefined();
    expect((await sharp(selected.bytes).raw().toBuffer())[3]).toBeGreaterThan(0);
    expect((await sharp(selected.bytes).raw().toBuffer())[3]).toBeLessThan(255);
  }

  it.each([[2048, 1024, 1600, 800], [1024, 2048, 800, 1600], [20, 10, 20, 10]])('normalizes %ix%i without upscaling or metadata', assertNormalization);

  // Exact 40M pixels and a >16K side need a measured harness budget, not a latency SLA.
  it('accepts the exact 40M-pixel boundary with a >16K side: normalizes 2000x20000 without upscaling or metadata', async () => {
    await assertNormalization(2000, 20000, 160, 1600);
  }, 30_000);

  it.each([6, 7])('orients rotated/reflected JPEG %i before resize', async (orientation) => {
    const source = await sharp({ create: { width: 120, height: 60, channels: 3, background: '#123456' } }).jpeg().withMetadata({ orientation }).toBuffer();
    const selected = await normalizeWorkspaceImage(source, 'screen.jpg', 80);
    expect(selected.data).toMatchObject({ source_dimensions: { width: 120, height: 60 }, oriented_dimensions: { width: 60, height: 120 }, sent_dimensions: { width: 40, height: 80 }, orientation_applied: true, resized: true });
    expect((await sharp(selected.bytes).metadata()).orientation).toBeUndefined();
  });

  it('uses original/integer overrides and refuses animation, invalid inputs and hard caps once', async () => {
    const source = await png(2000, 1000);
    expect((await normalizeWorkspaceImage(source, 'screen.png', 'original')).data.resized).toBe(false);
    expect((await normalizeWorkspaceImage(source, 'screen.png', 100)).data.sent_dimensions).toEqual({ width: 100, height: 50 });
    const animation = Buffer.concat([source.subarray(0, 8), Buffer.from([0,0,0,8]), Buffer.from('acTL'), Buffer.alloc(12), source.subarray(8)]);
    await expect(normalizeWorkspaceImage(animation, 'animated.png')).rejects.toThrow(/Animated/);
    await expect(normalizeWorkspaceImage(Buffer.from('not pixels'), 'fake.png')).rejects.toThrow(/Invalid/);
    await expect(normalizeWorkspaceImage(source.subarray(0, 40), 'truncated.png')).rejects.toThrow();
    await expect(normalizeWorkspaceImage(Buffer.alloc(MAX_IMAGE_SOURCE_BYTES + 1), 'huge.png')).rejects.toThrow(/32 MiB/);
    expect(viewImageInputSchema.safeParse({ path: 'x', max_dimension: 16385 }).success).toBe(false);
  });

  it('preserves the actual EXIF reflection rather than merely reporting oriented dimensions', async () => {
    const width = 120, height = 60;
    const pixels = Buffer.alloc(width * height * 3);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) pixels[(y * width + x) * 3 + (x < width / 2 ? 0 : 2)] = 255;
    const source = await sharp(pixels, { raw: { width, height, channels: 3 } }).jpeg({ quality: 100, chromaSubsampling: '4:4:4' }).withMetadata({ orientation: 2 }).toBuffer();
    const selected = await normalizeWorkspaceImage(source, 'reflected.jpg', 'original');
    expect(selected.data).toMatchObject({ orientation_applied: true, resized: false, sent_dimensions: { width, height } });
    const { data, info } = await sharp(selected.bytes).raw().toBuffer({ resolveWithObject: true });
    const left = (30 * width + 20) * info.channels;
    const right = (30 * width + 100) * info.channels;
    expect(data[left + 2]).toBeGreaterThan(240);
    expect(data[left]).toBeLessThan(15);
    expect(data[right]).toBeGreaterThan(240);
    expect(data[right + 2]).toBeLessThan(15);
  });

  it('enforces decoded pixel and selected-PNG caps without relaxing original or retrying conversion', async () => {
    const oversized = await png(4000, 10001);
    await expect(normalizeWorkspaceImage(oversized, 'too-many-pixels.png')).rejects.toThrow(/pixel|oversized/i);
    const pixels = Buffer.alloc(3000 * 2000 * 3);
    let seed = 0x12345678;
    for (let i = 0; i < pixels.length; i++) { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; pixels[i] = seed & 255; }
    const source = await sharp(pixels, { raw: { width: 3000, height: 2000, channels: 3 } }).png().toBuffer();
    expect(source.length).toBeGreaterThan(16 * 1024 * 1024);
    expect(source.length).toBeLessThan(MAX_IMAGE_SOURCE_BYTES);
    await expect(normalizeWorkspaceImage(source, 'noise.png', 'original')).rejects.toThrow(/Selected PNG exceeds 16 MiB/);
    expect((await normalizeWorkspaceImage(source, 'noise.png', 100)).data.sent_dimensions).toEqual({ width: 100, height: 67 });
  }, 30_000);

  it('converts a synthetic screenshot with small labels and lines without claiming text readability', async () => {
    // Exact original synthetic background/SVG, pre-rendered with Sharp 0.35.5
    // to avoid SVG/font work in the timed normalization regression.
    const source = readFileSync(new URL('../fixtures/labelled-screenshot.png', import.meta.url));
    const before = Buffer.from(source);
    const selected = await normalizeWorkspaceImage(source, 'labelled.png');
    expect(source).toEqual(before);
    expect(selected.data.sent_dimensions).toEqual({ width: 1600, height: 800 });
    const { data, info } = await sharp(selected.bytes).raw().toBuffer({ resolveWithObject: true });
    expect([...data.subarray((16 * info.width + 40) * info.channels, (16 * info.width + 40) * info.channels + 3)]).not.toEqual([12, 23, 34]);
  });

  it('admits exact project/work/own and peer tmp, blocks secret/internal/alias/outside and directories', async () => {
    const projectRoot = root();
    const outside = root();
    const bytes = await png(10, 10);
    const ctx = { authority: testWorkspaceAuthority('project'), projectRoot, selectedConfigPath: TEST_SELECTED_CONFIG_PATH, cardId: 'project', agentName: 'executor' as AgentName };
    for (const path of ['screen.png', '.saivage/work/screen.png', '.saivage/work/cards/project/tmp/screen.png', '.saivage/work/cards/card-a/tmp/screen?.png', '.saivage/work/cards/invalid/tmp/screen.png']) {
      mkdirSync(join(projectRoot, path, '..'), { recursive: true }); writeFileSync(join(projectRoot, path), bytes);
    }
    for (const path of ['screen.png', 'project:///screen.png', 'work:///screen.png', 'tmp:///project/screen.png'])
      expect(readWorkspaceImageSource(ctx, path, MAX_IMAGE_SOURCE_BYTES).bytes).toEqual(bytes);
    const peerPath = 'tmp:///card-a/screen%3F.png';
    const peerSource = readWorkspaceImageSource(ctx, peerPath, MAX_IMAGE_SOURCE_BYTES);
    expect(peerSource.bytes).toEqual(bytes);
    const sourcePath = '.saivage/work/cards/card-a/tmp/screen?.png';
    expect(peerSource.sourcePath).toBe(sourcePath);
    expect((await normalizeWorkspaceImage(peerSource.bytes, peerSource.sourcePath)).data)
      .toMatchObject({ source_path: sourcePath, sent_dimensions: { width: 10, height: 10 } });
    for (const unbound of [
      { ...ctx, cardId: undefined, authority: testWorkspaceAuthority() },
      { ...ctx, authority: testWorkspaceAuthority('card-a') },
      { ...ctx, agentName: undefined },
    ]) expect(() => readWorkspaceImageSource(unbound, peerPath, MAX_IMAGE_SOURCE_BYTES)).toThrow(/binding|named agent/);
    expect(() => readWorkspaceImageSource(ctx, 'tmp:///invalid/screen.png', MAX_IMAGE_SOURCE_BYTES)).toThrow('Invalid target card ID');
    writeFileSync(join(projectRoot, '.env'), bytes);
    writeFileSync(join(outside, 'screen.png'), bytes);
    symlinkSync(join(outside, 'screen.png'), join(projectRoot, 'outside.png'));
    symlinkSync(join(projectRoot, '.env'), join(projectRoot, 'secret.png'));
    symlinkSync(join(projectRoot, '.env'), join(projectRoot, '.saivage/work/cards/card-a/tmp/alias.png'));
    mkdirSync(join(projectRoot, '.saivage/repair-attic'), { recursive: true });
    writeFileSync(join(projectRoot, '.saivage/repair-attic/screen.png'), bytes);
    symlinkSync(join(projectRoot, '.saivage/repair-attic/screen.png'), join(projectRoot, 'attic-alias.png'));
    for (const path of ['.env', '.saivage/work/screen.png', '.saivage/repair-attic/screen.png', 'attic-alias.png', 'secret.png', 'outside.png', '.', 'system:///screen.png', 'record:///screen.png', 'cardwork:///card-a/public/screen.png', 'tmp:///card-a/alias.png'])
      expect(() => readWorkspaceImageSource(ctx, path, MAX_IMAGE_SOURCE_BYTES)).toThrow();
  });

  it('refuses selected image bytes through an alias and refuses an exact decoded publication spelling', async () => {
    const projectRoot = root();
    const work = join(projectRoot, '.saivage/work');
    mkdirSync(work, { recursive: true });
    const shaped = replacementTempPath('screen.dotted #.png', '12345678-1234-4abc-8def-123456789abc');
    const near = `${shaped}.other`;
    const bytes = await png(10, 10);
    const selected = join(work, 'custom-settings.png');
    writeFileSync(selected, bytes);
    writeFileSync(join(work, near), bytes);
    symlinkSync(selected, join(work, 'selected-alias.png'));
    const tool = workspaceToolBinders.find(({ name }) => name === 'view_image')!.bind({
      projectRoot, selectedConfigPath: selected, agentName: 'executor',
      cardId: 'project', authority: testWorkspaceAuthority('project'),
    });
    const invoke = (name: string) => tool.executor({ path: buildScopedPathUrl('work', [name]) },
      new AbortController().signal, testLlmToolInvocationContext({ toolName: 'view_image' }));
    for (const name of [shaped, 'custom-settings.png', 'selected-alias.png']) {
      const denied = await invoke(name);
      expect(denied).not.toHaveProperty('producedContent');
      expect(settleToolActionOutcome(settleToolExecutionForLlm(denied, testLlmToolInvocationContext()).providerOutcome)
        .providerResult).toMatchObject({ success: false, error: 'Raw file content is unavailable.' });
    }
    expect(await invoke(near)).toHaveProperty('producedContent.blocks.0.type', 'image');
  });

  it.each(['agent:executor:project', 'agent:analyst:global'] as const)('publishes under exact %s owner, retains pixels after source deletion, and fails strict selected use', async (sessionId) => {
    const projectRoot = root();
    const source = await png(30, 20); writeFileSync(join(projectRoot, 'screen.png'), source);
    const binder = (sessionId === 'agent:analyst:global' ? globalWorkspaceObservationToolBinders : workspaceToolBinders).find((tool) => tool.name === 'view_image')!;
    const tool = binder.bind({ authority: testWorkspaceAuthority(), projectRoot, selectedConfigPath: TEST_SELECTED_CONFIG_PATH, cardId: 'project', agentName: 'executor' as AgentName, store: {} as CardService });
    const execution = await tool.executor({ path: 'screen.png' }, new AbortController().signal, { sessionId } as unknown as LlmToolInvocationContext);
    const result = settleToolActionOutcome(settleToolExecutionForLlm(execution, testLlmToolInvocationContext({ sessionId })).providerOutcome).providerResult;
    expect(result.success).toBe(true);
    if (!result.success || result.content?.[0]?.type !== 'image') throw new Error('expected snapshot');
    const image = result.content[0].image;
    expect(readFileSync(join(projectRoot, 'screen.png'))).toEqual(source);
    unlinkSync(join(projectRoot, 'screen.png'));
    const path = conversationImageFile(projectRoot, sessionId, image.id);
    const imageRoot = join(path, '..');
    expect(readdirSync(imageRoot)).toEqual([`${image.id}.png`]);
    const materialized = await materializeConversationImage(projectRoot, sessionId, image);
    expect(Buffer.from(materialized.dataUrl.split(',')[1]!, 'base64')).toEqual(readFileSync(path));
    writeFileSync(join(imageRoot, 'unselected.png'), 'untouched');
    writeFileSync(path, 'corrupt');
    await expect(materializeConversationImage(projectRoot, sessionId, image)).rejects.toThrow(/length\/hash/);
    expect(readFileSync(join(imageRoot, 'unselected.png'), 'utf8')).toBe('untouched');
    unlinkSync(path);
    await expect(materializeConversationImage(projectRoot, sessionId, image)).rejects.toThrow(/ENOENT/);
    expect(isReadBlocked('.saivage/agents/conversations/analyst/images')).toBe(true);
    expect(isReadBlocked('.saivage/cards/project/children/a/conversations/executor/images/x.png')).toBe(true);
  });

  it('keeps image-free failures without requiring a fabricated invocation', async () => {
    const projectRoot = root(); writeFileSync(join(projectRoot, 'bad.png'), 'not pixels');
    const tool = workspaceToolBinders.find((tool) => tool.name === 'view_image')!.bind({ authority: testWorkspaceAuthority(), projectRoot, selectedConfigPath: TEST_SELECTED_CONFIG_PATH, agentName: 'executor' as AgentName });
    expect((await tool.executor({ path: 'bad.png' }, new AbortController().signal)).providerOutcome).toMatchObject({kind:'failed'});
    const execution = await tool.executor({ path: 'bad.png' }, new AbortController().signal, { sessionId: 'agent:executor:project' } as unknown as LlmToolInvocationContext);
    expect(settleToolActionOutcome(execution.providerOutcome).providerResult).toMatchObject({ success: false });
    expect(settleToolActionOutcome(execution.providerOutcome).providerResult).not.toHaveProperty('content');
  });

  it('strictly validates result metadata and uses the fixed raster accounting heuristic', async () => {
    const projectRoot = root();
    const selected = await normalizeWorkspaceImage(await png(10, 10), 'screen.png');
    const image = publishConversationImage(projectRoot, 'agent:analyst:global', selected.bytes, selected.data.sent_dimensions);
    expect(ToolResultSchema.safeParse({ success: false, error: 'failed', content: [{ type: 'image', image }] }).success).toBe(false);
    expect(() => assertViewImageResult({ ...selected.data, sent_dimensions: { width: 20, height: 10 } }, image)).toThrow();
    expect(rasterReservation({ width: 1024, height: 1024 })).toBe(2048);
    expect(rasterReservation({ width: 1600, height: 1600 })).toBe(5000);
    expect(rasterReservation({ width: 2048, height: 2048 })).toBe(8192);
    expect(rasterReservation({ width: 33, height: 1 })).toBe(4);
    expect(imageAccountingBytes(image)).toBeGreaterThan(image.byte_length);
    expect(imageEstimatedTokens(image)).toBeGreaterThan(rasterReservation(image));
  });
});
