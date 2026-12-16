import { describe, expect, it } from '@jest/globals';
import { spawnSync } from 'node:child_process';

const probe = String.raw`
  import assert from 'node:assert/strict';
  import { registerHooks } from 'node:module';
  import { relative, sep } from 'node:path';
  import { fileURLToPath, pathToFileURL } from 'node:url';

  const [, tree, entry, extension] = process.argv;
  const target = tree + '/' + entry + extension;
  const raster = tree + '/utils/static-raster' + extension;
  const seen = { target: false, raster: false, sharp: false, libvips: false, nativePackage: false };
  registerHooks({
    load(url, context, nextLoad) {
      const result = nextLoad(url, context);
      if (url.startsWith('file:')) {
        const path = relative(process.cwd(), fileURLToPath(url)).split(sep).join('/');
        if (path === target) seen.target = true;
        if (/(?:^|\/)utils\/static-raster\.[jt]s$/.test(path)) {
          assert.equal(path, raster);
          seen.raster = true;
        }
        if (path.includes('node_modules/sharp/')) {
          seen.sharp = true;
          if (path.endsWith('/libvips.mjs')) seen.libvips = true;
        }
        if (path.includes('node_modules/@img/sharp-')) seen.nativePackage = true;
      }
      return result;
    },
  });

  const api = await import(pathToFileURL(target).href);
  if (entry === 'contracts/index') {
    const diagnostics = api.projectAdmissionDiagnostics([{
      candidate: { provider: 'synthetic', model: '界'.repeat(60), account: null },
      kind: 'candidate_ineligible',
      reason: { kind: 'missing_context_window' },
    }]);
    // The 125-byte prefix budget cuts through the 42nd three-byte scalar.
    assert.equal(diagnostics.candidates[0].modelPreview, '界'.repeat(41) + '…');
  } else if (entry === 'utils/index') {
    assert.deepEqual(Object.keys(api).sort(), ['decodeTextBuffer', 'now', 'utf8SafeSlice']);
    assert.deepEqual(api.utf8SafeSlice('a界b', 0, 3), { content: 'a', bytes: 1 });
  }
  console.log(JSON.stringify(seen));
`;

for (const [tree, extension, preload] of [
  ['src', '.ts', ['--import', 'tsx']],
  ['dist/src', '.js', []],
] as const) {
  describe(`${tree} first-import raster dependencies`, () => {
    for (const [entry, requiresRaster] of [
      ['contracts/index', false],
      ['utils/index', false],
      ['tools/image-decode', true],
      ['persistence/conversation-image', true],
      ['application/read-models/workspace-file-read-model', true],
    ] as const) {
      it(entry, () => {
        const result = spawnSync(process.execPath, [
          ...preload, '--input-type=module', '--eval', probe, tree, entry, extension,
        ], {
          cwd: process.cwd(),
          env: { ...process.env, TSX_DISABLE_CACHE: '1' },
          encoding: 'utf8',
          timeout: 30_000,
        });
        if (result.error) throw result.error;
        expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: '' });
        expect(JSON.parse(result.stdout)).toEqual({
          target: true,
          raster: requiresRaster,
          sharp: requiresRaster,
          libvips: requiresRaster,
          nativePackage: requiresRaster ? expect.any(Boolean) : false,
        });
      });
    }
  });
}
