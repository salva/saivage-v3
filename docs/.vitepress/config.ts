import { defineConfig } from 'vitepress';

// `docs/working/` is local scratch (gitignored) and must not affect the docs build.
// Exclude it so scratch files never introduce dead links or appear in the built site.
//
// The same source builds for two serving prefixes: every running Saivage
// instance serves the site at /docs/, and GitHub Pages serves it at
// /<owner>.github.io/<repo>/. VitePress resolves asset and page URLs from
// `base`, so each host builds with its own explicit prefix through DOCS_BASE:
// unset (default '/docs/') for local, server, and release builds; set to
// '/<repo>/' by the GitHub Pages CI job.
const base = process.env.DOCS_BASE ?? '/docs/';

export default defineConfig({
  base,
  head: [['link', { rel: 'icon', type: 'image/svg+xml', href: `${base}brand/saivage-original.svg` }]],
  title: 'Saivage',
  description:
    'Give Saivage a clear specification. Its AI team can plan, implement, test, review and correct your software through to completion with minimal supervision.',
  srcExclude: ['working/**'],
  themeConfig: {
    logo: { light: '/brand/saivage-original.svg', dark: '/brand/saivage-dark-golden-blond.svg', alt: '' },
    nav: [
      { text: 'First project', link: '/guides/getting-started' },
      { text: 'Configure', link: '/guides/configuration' },
      { text: 'Runbook', link: '/runbook/', activeMatch: '^/runbook/' },
      { text: 'Develop', link: '/guides/development', activeMatch: '^/(guides/development$|development/|validation$)' },
      { text: 'Reference', link: '/reference/', activeMatch: '^/(reference/|spec/|architecture/|brand$)' },
    ],
    outline: 'deep',
    sidebar: [
      {
        text: 'Start here',
        collapsed: false,
        items: [
          { text: 'Choose a path', link: '/' },
          { text: 'How it works', link: '/overview' },
          { text: 'First project', link: '/guides/getting-started' },
          { text: 'Configuration guide', link: '/guides/configuration' },
          { text: 'Follow the work', link: '/guides/operating' },
        ],
      },
      {
        text: 'Operate',
        collapsed: true,
        items: [
          { text: 'Runbook decision map', link: '/runbook/' },
          { text: 'Deployment and startup', link: '/runbook/deployment' },
          { text: 'Runtime controls', link: '/runbook/runtime-control' },
          { text: 'Diagnosis', link: '/runbook/diagnosis' },
          { text: 'Analyst recovery', link: '/runbook/analyst-recovery' },
          { text: 'Evidence and provenance', link: '/runbook/evidence' },
          { text: 'Inbound and outbound MCP', link: '/runbook/mcp' },
          { text: 'Observed collections', link: '/runbook/observed-collections' },
          { text: 'Work garbage collection', link: '/runbook/work-gc' },
          { text: 'State adoption, repair and reset', link: '/runbook/state-adoption' },
        ],
      },
      {
        text: 'Contribute',
        collapsed: false,
        items: [
          { text: 'Develop Saivage', link: '/guides/development' },
          { text: 'Validation and CI', link: '/validation' },
          { text: 'Issue-fix protocol (maintainers)', link: '/development/issue-fix-protocol' },
        ],
      },
      {
        text: 'Look up',
        collapsed: false,
        items: [
          { text: 'Reference map', link: '/reference/' },
          { text: 'Configuration fields', link: '/reference/configuration' },
          { text: 'Native quality qualification', link: '/reference/quality-tool-qualification' },
          { text: 'Agent navigation', link: '/reference/agent-navigation' },
          { text: 'Brand assets', link: '/brand' },
        ],
      },
      {
        text: 'Specifications',
        collapsed: true,
        items: [
          { text: 'Specification map', link: '/spec/' },
          { text: 'System specification', link: '/spec/system-specification' },
          { text: 'Operator UI needs', link: '/spec/operator-ui-needs' },
          { text: 'Operator UI contracts', link: '/spec/operator-ui-contracts' },
        ],
      },
      {
        text: 'Architecture',
        collapsed: true,
        items: [
          { text: 'Find the owner', link: '/architecture/' },
          { text: 'System architecture', link: '/architecture/system-architecture' },
          { text: 'Durable format changes', link: '/architecture/durable-format-changes' },
          { text: 'Prompt handling', link: '/architecture/prompts' },
        ],
      },
    ],
    search: { provider: 'local' },
  },
});
