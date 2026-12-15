import { expect, jest } from '@jest/globals';
import { bindToolProvider } from './bind-tool-provider.js';
import { buildInvocationSurfaceFixture } from './invocation-surface-fixture.js';
import { testWorkspaceAuthority } from './capability-grants.js';

const example = 'inert-websearch-example';
export const websearchDestinationArgs = { query: `password=${example}`, max_results: 2 };
export const websearchDestinationResult = {
  success: true,
  data: {
    query: websearchDestinationArgs.query,
    results: [
      { title: `Ordinary password=${example} example`, url: 'https://direct.example.test/path?x=1#one', snippet: '' },
      { title: 'Ordinary wrapped link', url: 'https://wrapped.example.test/path?x=2#two', snippet: '' },
    ],
  },
};

export async function withWebsearchDestinations(
  projectRoot: string,
  run: (surface: ReturnType<typeof buildInvocationSurfaceFixture>) => Promise<void>,
): Promise<void> {
  const links = [
    ['https://example-user@direct.example.test/rejected', 'Rejected direct link'],
    [`/l/?uddg=${encodeURIComponent(`https://:${example}@wrapped.example.test/rejected`)}`, 'Rejected wrapped link'],
    [websearchDestinationResult.data.results[0]!.url, websearchDestinationResult.data.results[0]!.title],
    [`/l/?uddg=${encodeURIComponent(websearchDestinationResult.data.results[1]!.url)}`, websearchDestinationResult.data.results[1]!.title],
  ];
  const html = links.map(([href, title]) => `<a class="result__a" href="${href}">${title}</a>`).join('\n');
  const lookup = jest.fn(async (_hostname: string, _options: { all: true; verbatim: true }) =>
    [{ address: '93.184.216.34', family: 4 }],
  );
  jest.unstable_mockModule('node:dns/promises', () => ({ lookup }));
  const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(html));
  try {
    await jest.isolateModulesAsync(async () => {
      const { webToolBinders } = await import('../../src/tools/web-tools.js');
      const surface = buildInvocationSurfaceFixture('analyst', [
        bindToolProvider('web', webToolBinders('global'), { projectRoot, agentName: 'analyst', authority: testWorkspaceAuthority() }),
      ]);
      await run(surface);
      expect(lookup).toHaveBeenCalledTimes(1);
      expect(lookup).toHaveBeenCalledWith('duckduckgo.com', { all: true, verbatim: true });
      expect(fetch).toHaveBeenCalledTimes(1);
    });
  } finally {
    fetch.mockRestore();
    jest.unstable_unmockModule('node:dns/promises');
  }
}
