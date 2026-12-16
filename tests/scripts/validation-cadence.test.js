import { describe, expect, it } from '@jest/globals';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parse, stringify } from 'yaml';
import { verifyValidationCadence } from '../../scripts/check-validation-cadence.js';

const TERMINAL_CHILD_PATH = 'tests/boot/app-terminal-child-process.test.ts';
const TERMINAL_CHILD_IGNORE_REGEX = String.raw`<rootDir>/tests/boot/app-terminal-child-process\.test\.ts$`;
const TERMINAL_CHILD_COMMAND = `NODE_OPTIONS=--experimental-vm-modules node --no-compilation-cache ./node_modules/jest/bin/jest.js --runInBand --runTestsByPath ${TERMINAL_CHILD_PATH} --testPathIgnorePatterns='<rootDir>/tests/(playwright|e2e)/'`;
const REDACTION_PROGRESS_PATH = 'tests/utils/redaction-key-progress.test.ts';
const REDACTION_PROGRESS_IGNORE_REGEX = String.raw`<rootDir>/tests/utils/redaction-key-progress\.test\.ts$`;
const REDACTION_PROGRESS_COMMAND = `NODE_OPTIONS=--experimental-vm-modules node --no-compilation-cache ./node_modules/jest/bin/jest.js --runInBand --runTestsByPath ${REDACTION_PROGRESS_PATH} --testPathIgnorePatterns='<rootDir>/tests/(playwright|e2e)/'`;
const JEST_IGNORE_PATTERNS = [
  '<rootDir>/tests/playwright/',
  '<rootDir>/tests/e2e/',
  TERMINAL_CHILD_IGNORE_REGEX,
  REDACTION_PROGRESS_IGNORE_REGEX,
];
const CANONICAL_JEST = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).jest;

function withFixture(files, testFn) {
  const root = mkdtempSync(join(tmpdir(), 'saivage-validation-cadence-'));
  try {
    for (const [relativePath, content] of Object.entries(files)) {
      const fullPath = join(root, relativePath);
      mkdirSync(join(fullPath, '..'), { recursive: true });
      writeFileSync(fullPath, content);
    }
    testFn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const PACKAGE_SCRIPTS = {
  ...Object.fromEntries(Object.entries(JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).scripts)
    .filter(([name]) => name === 'pretest' || name === 'check:test-partitions' || name.startsWith('test:focus'))),
  'docs:verify': 'bash scripts/docs-verify.sh',
  'docs:build': 'vitepress build docs',
  typecheck: 'tsc --noEmit',
  build: 'tsc',
  test: 'npm run test:parallel -- --maxWorkers=2 && npm run test:redaction-progress && npm run test:terminal-child',
  'test:parallel': 'NODE_OPTIONS=--experimental-vm-modules node --no-compilation-cache ./node_modules/jest/bin/jest.js',
  'test:terminal-child': TERMINAL_CHILD_COMMAND,
  'test:redaction-progress': REDACTION_PROGRESS_COMMAND,
  'test:direct': 'NODE_OPTIONS=--experimental-vm-modules node --no-compilation-cache ./node_modules/jest/bin/jest.js',
  'test:e2e': "NODE_OPTIONS=--experimental-vm-modules node --no-compilation-cache ./node_modules/jest/bin/jest.js tests/e2e/ --testPathIgnorePatterns='<rootDir>/tests/playwright/'",
  'audit:root': 'npm audit --audit-level=high --omit=dev',
  'audit:web': 'cd web && npm audit --audit-level=high --omit=dev',
  'audit:security': 'npm run audit:root && npm run audit:web',
  'audit:security:all': 'npm audit --audit-level=moderate && cd web && npm audit --audit-level=moderate',
  'deps:freshness': 'node scripts/check-dependency-freshness.js',
  'deps:review': 'npm run audit:security:all && npm run deps:freshness',
  'check:export-consumers': 'node scripts/check-export-consumers.js',
  'test:import-boundaries': 'node scripts/check-import-boundaries.cjs --self-test && node --test tests/scripts/import-boundary-ratchet.test.cjs && node scripts/check-import-boundaries.cjs',
  lint: 'npm run check:export-consumers && npm run check:stamp-producers && eslint src/ && npm run test:import-boundaries && node scripts/check-web-component-boundaries.cjs && npm run format',
  'web:typecheck': 'cd web && npm run typecheck',
  'web:test': 'cd web && npm run test',
  'web:test:operator-smoke': 'cd web && npx vitest run src/__tests__/operator-cockpit-smoke.test.ts && cd .. && npm run web:test:operator-browser --',
  'web:test:operator-browser': 'npx playwright test -c tests/playwright/smoke/playwright.config.ts tests/playwright/smoke/preview.spec.ts',
  'web:test:analyst-ui': 'cd web && npx vitest run src/__tests__/analyst-chat-panel.test.ts',
  'validate:docs': 'npm run docs:verify',
  'validate:routine': 'npm run typecheck && npm run check:export-consumers && npm run check:canonical-persistence-drift && npm run test:direct -- --runInBand tests/architecture && npm run docs:verify',
  'validate:ui-smoke': 'npm run web:test:operator-smoke',
  'validate:ui': 'npm run web:typecheck && npm run web:test && npm run web:test:operator-browser',
  'validate:release': 'npm run typecheck && npm run build && npm test && npm run test:e2e && npm run web:test:operator-smoke && npm run docs:verify',
  'web:test:e2e:install': 'playwright install chromium',
  'web:test:e2e:preview-smoke': 'playwright test -c tests/playwright/smoke/playwright.config.ts',
  'web:test:e2e:browser-client-smoke': 'playwright test -c tests/playwright/browser-client/chat-api-client-browser.config.ts',
  'web:test:e2e:branding-smoke': 'playwright test -c tests/playwright/branding/playwright.config.ts',
  'web:test:e2e:smoke': 'npm run web:test:e2e:preview-smoke && npm run web:test:e2e:browser-client-smoke && npm run web:test:e2e:branding-smoke',
};

const PACKAGE_JSON = JSON.stringify({
  engines: { node: '>=24 <25', npm: '>=10 <12' },
  scripts: PACKAGE_SCRIPTS,
  jest: { ...CANONICAL_JEST, testPathIgnorePatterns: JEST_IGNORE_PATTERNS },
});

const WEB_PACKAGE_JSON = JSON.stringify({
  engines: { node: '>=24 <25', npm: '>=10 <12' },
  scripts: { build: 'vite build' },
});

const VALID_PROFILE_DOCS = '```bash\nnpm run check:export-consumers\nnpm run validate:docs\nnpm run validate:routine\nnpm run validate:ui-smoke\nnpm run validate:ui\nnpm run validate:release\nnpm run audit:security\nnpm run deps:review\n```\n';

const VALID_PLAYWRIGHT_DOCS = `
\`\`\`bash
npm ci
(cd web && npm ci)
npm run build
\`\`\`
See \`tests/playwright/smoke/preview.spec.ts\`.
`;

const VALID_DOCS_VERIFY = `#!/usr/bin/env bash
set -euo pipefail
npm run docs:build
node scripts/check-existing.js
NODE_OPTIONS=--experimental-vm-modules npx jest tests/existing.test.js --runInBand --forceExit || ALL_OK=false
`;

const VALID_WORKFLOW = readFileSync(new URL('../../.github/workflows/validation.yml', import.meta.url), 'utf8');
const PATH_JOBS = [
  ['backend-jest-build', 'BACKEND'], ['backend-e2e', 'BACKEND_E2E'],
  ['ui-vitest', 'UI'], ['browser-smoke', 'BROWSER'],
  ['dependency-hygiene', 'DEPENDENCY'], ['lint-guards', 'LINT_GUARDS'],
];

function shellEnv(root) {
  return { PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
    GITHUB_OUTPUT: join(root, 'output'), GITHUB_STEP_SUMMARY: join(root, 'summary') };
}

function classify(paths, expectedTrue, { base, head, failDiff = false, workflow = VALID_WORKFLOW } = {}) {
  withFixture({}, (root) => {
    const env = shellEnv(root);
    const git = (...args) => {
      const result = spawnSync('git', args, { cwd: root, env, encoding: 'utf8' });
      expect(result.status).toBe(0);
      return result.stdout.trim();
    };
    git('init', '--quiet', '--template=');
    git('commit', '--quiet', '--allow-empty', '-m', 'base');
    const baseSha = git('rev-parse', 'HEAD');
    for (const file of paths) {
      mkdirSync(join(root, file, '..'), { recursive: true });
      writeFileSync(join(root, file), 'fixture\n');
    }
    git('add', '--all');
    git('commit', '--quiet', '--allow-empty', '-m', 'head');
    const headSha = git('rev-parse', 'HEAD');
    const script = parse(workflow).jobs['classify-changes'].steps.find((step) => step.id === 'classify').run
      .replaceAll('${{ github.event.before }}', base ?? baseSha).replaceAll('${{ github.sha }}', head ?? headSha);
    // Only the otherwise hard-to-induce diff failure is injected; all other Git calls are real.
    const diffFailure = failDiff ? 'git() { if [[ "$1" == diff ]]; then return 1; fi; command git "$@"; }\n' : '';
    const result = spawnSync('bash', ['--noprofile', '--norc', '-c', diffFailure + script], { cwd: root, env, encoding: 'utf8' });
    expect(result.status).toBe(0);
    const outputs = Object.fromEntries(readFileSync(env.GITHUB_OUTPUT, 'utf8').trimEnd().split('\n').map((line) => {
      const equals = line.indexOf('=');
      return [line.slice(0, equals), line.slice(equals + 1)];
    }));
    expect(Object.keys(outputs).sort()).toEqual(['backend', 'browser', 'docs_only', 'package_or_workflow', 'run_all', 'summary', 'ui']);
    for (const name of Object.keys(outputs).filter((name) => name !== 'summary')) {
      expect(outputs[name]).toBe(expectedTrue.includes(name) ? 'true' : 'false');
    }
  });
}

function aggregate(overrides = {}, workflow = VALID_WORKFLOW) {
  const { expectedStatus = 0, ...values } = overrides;
  withFixture({}, (root) => {
    const env = { ...shellEnv(root), CLASSIFIER_RESULT: 'success', ROUTINE_RESULT: 'success', CLASSIFIER_SUMMARY: 'fixture' };
    for (const [, prefix] of PATH_JOBS) Object.assign(env, { [`${prefix}_APPLIES`]: 'false', [`${prefix}_RESULT`]: 'skipped' });
    Object.assign(env, values);
    const script = parse(workflow).jobs['validation-required'].steps.find((step) => typeof step.run === 'string').run;
    const result = spawnSync('bash', ['--noprofile', '--norc', '-c', script], { cwd: root, env, encoding: 'utf8' });
    expect(result.status).toBe(expectedStatus);
  });
}

describe('actual workflow shell decisions', () => {
  const all = ['backend', 'ui', 'browser', 'package_or_workflow', 'run_all'];
  it.each([
    ['empty', [], ['docs_only']],
    ['docs-only', ['docs/page.txt', 'architecture-audit/report.txt', 'audit-findings/report.txt', 'ui-findings/report.txt', 'notes.md', 'EADME.md'], ['docs_only']],
    ['backend', ['src/runtime/task.ts', 'bin/tool.js', 'scripts/check.js', 'tests/unit/check.ts', 'jest.config.js', 'tsconfig.test.json'], ['backend']],
    ['contracts', ['src/contracts/api.ts'], ['backend', 'ui', 'browser']],
    ['schemas', ['src/schemas/api.ts'], ['backend', 'ui', 'browser']],
    ['web', ['web/src/view.vue'], ['ui', 'browser']],
    ['Playwright-only', ['tests/playwright/smoke/example.spec.ts'], ['ui', 'browser']],
    ...['docs/.vitepress/theme/index.ts', 'docs/public/brand/saivage-original.svg', 'docs/brand.md', 'docs/index.md']
      .map((file) => [file, [file], ['docs_only', 'ui', 'browser']]),
    ...['package.json', 'package-lock.json', 'web/package.json', 'web/package-lock.json'].map((file) => [file, [file], ['backend', 'ui', 'browser', 'package_or_workflow']]),
    ['workflow', ['.github/workflows/example.yml'], all],
    ['unknown', ['unknown.txt'], all],
    ['mixed docs/unknown', ['docs/page.md', 'unknown.txt'], all],
  ])('classifies %s committed paths', (_label, paths, expected) => classify(paths, expected));

  it.each([
    ['zero base', { base: '0'.repeat(40) }], ['missing base', { base: '' }],
    ['missing head', { head: '' }], ['unavailable base', { base: 'f'.repeat(40) }],
    ['unavailable head', { head: 'f'.repeat(40) }], ['failed diff', { failDiff: true }],
  ])('promotes all gates for %s', (_label, options) => classify(['docs/page.md'], all, options));

  it('admits selected successes and unselected skips', () => {
    aggregate();
    aggregate(Object.fromEntries(PATH_JOBS.flatMap(([, prefix]) => [[`${prefix}_APPLIES`, 'true'], [`${prefix}_RESULT`, 'success']])));
    aggregate({ BACKEND_APPLIES: 'true', BACKEND_RESULT: 'success' });
  });
  it.each(['CLASSIFIER_RESULT', 'ROUTINE_RESULT'])('rejects failed %s', (name) => {
    aggregate({ [name]: 'failure', expectedStatus: 1 });
  });
  it.each(PATH_JOBS)('enforces %s result admission', (_job, prefix) => {
    for (const result of ['failure', 'cancelled', 'skipped']) aggregate({ [`${prefix}_APPLIES`]: 'true', [`${prefix}_RESULT`]: result, expectedStatus: 1 });
    for (const result of ['success', 'failure', 'cancelled']) aggregate({ [`${prefix}_RESULT`]: result, expectedStatus: 1 });
  });
});

function mutateWorkflow(search, replacement = '') {
  expect(VALID_WORKFLOW).toContain(search);
  return VALID_WORKFLOW.replace(search, replacement);
}

function packageJson({ scripts = PACKAGE_SCRIPTS, ignorePatterns = JEST_IGNORE_PATTERNS } = {}) {
  return JSON.stringify({
    engines: { node: '>=24 <25', npm: '>=10 <12' },
    scripts,
    jest: { ...CANONICAL_JEST, testPathIgnorePatterns: ignorePatterns },
  });
}

function expectPackageFailure(packageJsonText, expected) {
  withFixture(validFiles({ 'package.json': packageJsonText }), (root) => {
    const result = verifyValidationCadence({ root });
    expect(result.ok).toBe(false);
    expect(result.failures).toContainEqual(expect.stringContaining(expected));
  });
}

function expectWorkflowFailure(workflow, expected) {
  withFixture(validFiles({ '.github/workflows/validation.yml': workflow }), (root) => {
    const result = verifyValidationCadence({ root });
    expect(result.ok).toBe(false);
    expect(result.failures).toContainEqual(expect.stringContaining(expected));
  });
}

function validFiles(overrides = {}) {
  return {
    'package.json': PACKAGE_JSON,
    'README.md': '```bash\nnpm run docs:verify\nnpm run typecheck\nnpm run build\nnpm test\nnpm run test:terminal-child\nnpm run web:test:operator-smoke\n```\n' + VALID_PROFILE_DOCS + VALID_PLAYWRIGHT_DOCS,
    'docs/validation.md': '```bash\nnpm run test:terminal-child\nnpm run test:redaction-progress\nnpm run web:test:operator-browser\n```\n',
    'web/package.json': WEB_PACKAGE_JSON,
    'docs/architecture/system-architecture.md': 'Run Saivage with Node.js 24; package.json engines require `node >=24 <25` and `npm >=10 <12`, matching CI.\nCanonical commands include `npm run web:test:analyst-ui` and `npm run web:test:operator-smoke`.\n```bash\nnpm run docs:build\nnpm run web:test\n```\n' + VALID_PROFILE_DOCS,
    '.github/workflows/validation.yml': VALID_WORKFLOW,
    'scripts/docs-verify.sh': VALID_DOCS_VERIFY,
    'scripts/check-existing.js': '#!/usr/bin/env node\n',
    'scripts/check-dependency-freshness.js': '#!/usr/bin/env node\n',
    'scripts/check-export-consumers.js': '#!/usr/bin/env node\n',
    'scripts/check-test-partitions.js': '#!/usr/bin/env node\n',
    'scripts/jest-focused.config.cjs': readFileSync(new URL('../../scripts/jest-focused.config.cjs', import.meta.url), 'utf8'),
    'tests/existing.test.js': 'test("ok", () => {});\n',
    'tests/playwright/smoke/playwright.config.ts': "testDir: '.'\ntestMatch: /.*\\.spec\\.ts/\n",
    'tests/playwright/smoke/preview.spec.ts': 'test();\n',
    'tests/playwright/browser-client/chat-api-client-browser.config.ts': "testDir: '.'\ntestMatch: /(^|\\/)chat-api-client-browser\\.spec\\.ts$/\n",
    'tests/playwright/browser-client/client.spec.ts': 'test();\n',
    'tests/playwright/branding/playwright.config.ts': "testDir: '.'\ntestMatch: '*.spec.ts'\n",
    'tests/playwright/branding/branding.spec.ts': 'test();\n',
    ...overrides,
  };
}

describe('validation cadence guard', () => {
  it.each(['pretest', 'check:test-partitions', 'test:focus',
    ...['storage', 'execution', 'interfaces', 'configuration', 'tooling'].map((name) => `test:focus:${name}`)])
  ('rejects missing or drifted %s wiring', (name) => {
    expectPackageFailure(packageJson({ scripts: { ...PACKAGE_SCRIPTS, [name]: undefined } }), `script "${name}" must be exactly`);
    expectPackageFailure(packageJson({ scripts: { ...PACKAGE_SCRIPTS, [name]: `${PACKAGE_SCRIPTS[name]} --runInBand` } }), `script "${name}" must be exactly`);
  });
  it('rejects focused project contract drift instead of silently copying a second contract', () => {
    withFixture(validFiles({
      'scripts/jest-focused.config.cjs': readFileSync(new URL('../../scripts/jest-focused.config.cjs', import.meta.url), 'utf8')
        + '\nmodule.exports.projects[0].testEnvironment = "jsdom";\n',
    }), (root) => {
      expect(verifyValidationCadence({ root }).failures).toContainEqual(expect.stringContaining('must inherit the package Jest contract'));
    });
  });
  it('sets isolated native paths at step runtime rather than unavailable job runner context', () => {
    const { jobs } = parse(VALID_WORKFLOW);
    for (const name of ['backend-jest-build', 'browser-smoke']) {
      const job = jobs[name];
      expect(job.env).toEqual({ NODE_DISABLE_COMPILE_CACHE: '1' });
      const setupIndex = job.steps.findIndex((step) => step.name === 'Set isolated quality paths');
      const provisionIndex = job.steps.findIndex((step) => step.name === 'Provision exact isolated quality prerequisites');
      expect(setupIndex).toBeGreaterThanOrEqual(0);
      expect(provisionIndex).toBeGreaterThan(setupIndex);
      expect(job.steps[setupIndex].shell).toBe('bash');
      expect(job.steps[setupIndex].run.trim()).toBe(
        String.raw`printf 'SAIVAGE_QUALITY_NATIVE_ROOT=%s/saivage-quality-native\nSAIVAGE_QUALITY_TEST_SCRATCH=%s\n' "$RUNNER_TEMP" "$RUNNER_TEMP" >> "$GITHUB_ENV"`,
      );
    }
  });

  it('accepts detailed cadence at its validation-reference owner without README duplication', () => {
    const files = validFiles();
    files['docs/validation.md'] += files['README.md'] + files['docs/architecture/system-architecture.md'];
    files['README.md'] = '# Saivage\nSee the validation reference.\n';
    files['docs/architecture/system-architecture.md'] = '# Architecture\n';
    withFixture(files, (root) => {
      expect(verifyValidationCadence({ root }).failures).toEqual([]);
    });
  });

  it('requires terminal-child documentation at the reference owner even if README mentions it', () => {
    withFixture(validFiles({ 'docs/validation.md': '# Validation\n' }), (root) => {
      expect(verifyValidationCadence({ root }).failures).toContain('docs/validation.md must document npm run test:terminal-child');
    });
  });
  it('requires redaction-progress documentation at the reference owner', () => {
    withFixture(validFiles({ 'docs/validation.md': 'npm run test:terminal-child\n' }), (root) => {
      expect(verifyValidationCadence({ root }).failures).toContain('docs/validation.md must document npm run test:redaction-progress');
    });
  });

  describe('single parsed workflow authority', () => {
    const routineRun = '        run: npm run validate:routine';
    const representations = [
      ['quoted', '        "run": "npm run validate:routine" # benign comment'],
      ['escaped', '        "run": "npm run validate\\u003aroutine"'],
      ['flow step', '        "run": "npm run validate:routine"'],
      ['literal/chomped', '        run: |-\n          # ignored shell comment\n          npm run validate:routine'],
      ['folded', '        run: >-\n          npm run\n          validate:routine'],
      ['continued', '        run: |\n          NODE_ENV=test npm run \\\n            validate:routine'],
    ];
    it.each(representations)('accepts decoded %s coverage once', (label, replacement) => {
      let workflow = mutateWorkflow(routineRun, replacement)
        .replace('permissions:\n  contents: read', '"permissions": {"contents": read} # defaults')
        .replace('concurrency:\n  group: ${{ github.workflow }}-${{ github.ref }}\n  cancel-in-progress: true',
          '"concurrency": {"group": "${{ github.workflow }}-${{ github.ref }}", "cancel-in-progress": true}');
      if (label === 'flow step') workflow = workflow.replace('      - name: Routine validation profile\n' + replacement,
        '      - {"name": Routine validation profile, "run": "npm run validate:routine"}');
      withFixture(validFiles({ '.github/workflows/validation.yml': workflow }), (root) => {
        const result = verifyValidationCadence({ root });
        expect(result.failures).toEqual([]);
        expect(result.workflowCommandsChecked.filter((entry) => entry.includes('npm run validate:routine'))).toHaveLength(1);
      });
    });

    it.each([
      ['npm run nonexistent', 'has no "nonexistent" script'],
      ['node scripts/nonexistent.js', 'script file does not exist'],
      ['npm run test:direct -- --passWithNoTests', 'must not use --passWithNoTests'],
      ['npm run test:allow-empty', 'must not reference allow-empty script'],
    ])('rejects decoded flow command %s at its owning scalar', (command, expected) => {
      const workflow = mutateWorkflow('      - name: Routine validation profile\n' + routineRun,
        `      - {"name": Routine validation profile, "run": "${command}"}`);
      withFixture(validFiles({ '.github/workflows/validation.yml': workflow }), (root) => {
        const result = verifyValidationCadence({ root, packageScripts: { ...PACKAGE_SCRIPTS, 'test:allow-empty': 'jest --passWithNoTests' } });
        expect(result.failures).toContainEqual(expect.stringMatching(new RegExp(`^\\.github/workflows/validation\\.yml:\\d+ routine-docs step \\d+: .*${expected}`)));
      });
    });

    it.each([
      ['missing permissions', undefined, 'top-level least-privilege permissions'],
      ['wrong contents', { contents: 'write' }, 'must include contents: read'],
      ['write default', { contents: 'read', checks: 'write' }, 'must not request write permissions'],
      ['read-all', 'read-all', 'must not use broad workflow permissions'],
    ])('rejects %s without conflating Pages permissions', (_label, permissions, expected) => {
      const workflow = parse(VALID_WORKFLOW);
      workflow.permissions = permissions;
      expectWorkflowFailure(stringify(workflow), expected);
    });
    it.each([
      undefined, { group: 'fixture', 'cancel-in-progress': false },
      { group: 'fixture' }, { group: ' ', 'cancel-in-progress': true },
      { group: 'fixture', 'cancel-in-progress': 'true' },
    ])('rejects incomplete concurrency %j', (concurrency) => {
      const workflow = parse(VALID_WORKFLOW);
      workflow.concurrency = concurrency;
      expectWorkflowFailure(stringify(workflow), 'concurrency');
    });

    it.each([24, '24'])('accepts Node version %j on the setup step and reordered jobs', (version) => {
      const workflow = parse(VALID_WORKFLOW);
      workflow.jobs['routine-docs'].steps[1].with['node-version'] = version;
      workflow.jobs = { note: { steps: [{ run: 'npm run validate:docs' }] }, ...Object.fromEntries(Object.entries(workflow.jobs).reverse()) };
      withFixture(validFiles({ '.github/workflows/validation.yml': stringify(workflow) }), (root) => {
        expect(verifyValidationCadence({ root }).failures).toEqual([]);
      });
    });
    it.each(['wrong value', 'wrong action', 'unrelated input', 'missing cache'])('rejects %s setup ownership', (mutation) => {
      const workflow = parse(VALID_WORKFLOW);
      const steps = workflow.jobs['routine-docs'].steps;
      const node = steps[1];
      if (mutation === 'wrong value') node.with['node-version'] = 20;
      if (mutation === 'wrong action') node.uses = 'actions/setup-node@v3';
      if (mutation === 'unrelated input') {
        delete node.with['node-version'];
        steps.unshift({ uses: 'example/unrelated@v1', with: { 'node-version': 24 } });
      }
      if (mutation === 'missing cache') delete node.with.cache;
      expectWorkflowFailure(stringify(workflow), mutation === 'missing cache' ? 'Node setup must retain npm caching' : 'routine-docs must set up Node 24');
    });

    it('does not borrow missing coverage from names, comments or another job', () => {
      const workflow = parse(VALID_WORKFLOW);
      const steps = workflow.jobs['routine-docs'].steps;
      steps[steps.length - 1] = { name: 'npm run validate:routine', run: '# npm run validate:routine\necho complete' };
      workflow.jobs.note = { steps: [{ run: 'npm run validate:routine' }] };
      expectWorkflowFailure(stringify(workflow), 'routine-docs must run npm run validate:routine');
    });
    it('does not join web install evidence across steps', () => {
      const workflow = parse(VALID_WORKFLOW);
      workflow.jobs['routine-docs'].steps.splice(3, 1, { run: 'cd web' }, { run: 'npm ci' });
      expectWorkflowFailure(stringify(workflow), 'routine-docs must run cd web && npm ci');
    });
    it('checks continued missing commands once after decoding', () => {
      const workflow = mutateWorkflow(routineRun, '        run: |-\n          npm run \\\n            nonexistent');
      withFixture(validFiles({ '.github/workflows/validation.yml': workflow }), (root) => {
        const result = verifyValidationCadence({ root });
        expect(result.failures.filter((entry) => entry.includes('has no "nonexistent" script'))).toHaveLength(1);
      });
    });
    it('keeps benign explanatory prose outside bounded secret forms admissible', () => {
      const workflow = '# Credential policy: validation needs no private credentials.\n' + VALID_WORKFLOW;
      withFixture(validFiles({ '.github/workflows/validation.yml': workflow }), (root) => {
        expect(verifyValidationCadence({ root }).failures).toEqual([]);
      });
    });
    it('rejects duplicate quoted permission keys before semantic checking', () => {
      expectWorkflowFailure(mutateWorkflow('permissions:\n  contents: read',
        '"permissions": {"contents": read, contents: read}'), 'Map keys must be unique');
    });
    it.each([
      ['root', (workflow) => { workflow.env = { API_TOKEN: 'fixture' }; }, 'must not assign'],
      ['job', (workflow) => { workflow.jobs['routine-docs'].env = { SAIVAGE_API_TOKEN: 'fixture' }; }, 'must not set or reference'],
      ['step', (workflow) => { workflow.jobs['routine-docs'].steps[0].env = { API_KEY: 'fixture' }; }, 'must not assign'],
      ['action input', (workflow) => { workflow.jobs['routine-docs'].steps[0].with = { input: '${{ secrets.EXAMPLE }}' }; }, 'must not reference GitHub secrets'],
      ['run', (workflow) => { workflow.jobs['routine-docs'].steps.push({ run: 'echo password' }); }, 'must not echo'],
    ])('retains bounded lexical secret checks at %s locations', (_label, mutate, expected) => {
      const workflow = parse(VALID_WORKFLOW);
      mutate(workflow);
      withFixture(validFiles({ '.github/workflows/validation.yml': stringify(workflow) }), (root) => {
        expect(verifyValidationCadence({ root }).failures).toContainEqual(expect.stringMatching(new RegExp(`^\\.github/workflows/validation\\.yml:\\d+ ${expected}`)));
      });
    });
    it.each([
      ['root', '[]', 'workflow must be a mapping'],
      ['jobs', VALID_WORKFLOW.replace('jobs:', 'jobs: []\nunused:'), 'must define a jobs mapping'],
      ['step', mutateWorkflow(routineRun, '        run: 24'), 'run must be a string'],
    ])('fails clearly on invalid %s structure', (_label, workflow, expected) => expectWorkflowFailure(workflow, expected));
  });

  it('runs the unique Chromium host-dependency step as the direct Playwright command', () => {
    const steps = parse(VALID_WORKFLOW).jobs['browser-smoke'].steps
      .filter((step) => step.name === 'Install Chromium host dependencies');
    expect(steps).toHaveLength(1);
    expect(steps[0].run).toBe('npx playwright install-deps chromium');
  });

  it('allows representation changes and independent check ordering without changing shell decisions', () => {
    const workflow = parse(VALID_WORKFLOW);
    const classifier = workflow.jobs['classify-changes'];
    classifier.outputs = Object.fromEntries(Object.entries(classifier.outputs).reverse());
    const classifyStep = classifier.steps.find((step) => step.id === 'classify');
    classifyStep.run = classifyStep.run.replaceAll('recognized', 'known_path').replaceAll('classify_file', 'select_path')
      .replace('changed-file classification completed', 'path selection finished').replace('### Validation path classification', '### Paths');
    const required = workflow.jobs['validation-required'];
    required.needs.reverse();
    required.steps[0].env = Object.fromEntries(Object.entries(required.steps[0].env).reverse());
    required.steps[0].run = required.steps[0].run.replaceAll('require_success', 'check_success').replaceAll('require_applicable', 'check_selected')
      .replace('### Required validation aggregate', '### Conclusions');
    for (const name of ['routine-docs', 'backend-jest-build', 'browser-smoke']) {
      const steps = workflow.jobs[name].steps;
      const root = steps.findIndex((step) => step.run === 'npm ci');
      const web = steps.findIndex((step) => step.run === 'cd web && npm ci');
      expect(root).toBeGreaterThanOrEqual(0);
      expect(web).toBeGreaterThanOrEqual(0);
      expect(root).not.toBe(web);
      [steps[root], steps[web]] = [steps[web], steps[root]];
    }
    const browser = workflow.jobs['browser-smoke'].steps;
    const chromium = browser.findIndex((step) => step.name === 'Install Chromium browser');
    const deps = browser.findIndex((step) => step.name === 'Install Chromium host dependencies');
    expect(chromium).toBeGreaterThanOrEqual(0);
    expect(deps).toBeGreaterThanOrEqual(0);
    expect(chromium).not.toBe(deps);
    [browser[chromium], browser[deps]] = [browser[deps], browser[chromium]];
    browser.splice(browser.length - 1, 0, { name: 'Harmless note', run: 'echo complete' });
    browser.at(-1).with.path = 'tmp/playwright-results\ntmp/playwright-report\n';
    workflow.jobs['backend-e2e'].steps.splice(2, 0, { run: 'echo setup' });
    const scripts = { ...PACKAGE_SCRIPTS };
    for (const name of ['validate:routine', 'test:import-boundaries', 'lint', 'validate:release']) scripts[name] = scripts[name].split(' && ').reverse().join(' && ');
    const files = validFiles({ 'package.json': packageJson({ scripts, ignorePatterns: [...JEST_IGNORE_PATTERNS].reverse() }),
      '.github/workflows/validation.yml': stringify(workflow) });
    files['README.md'] += '\nValidation documentation may explain these commands in fresh wording.\n';
    files['docs/architecture/system-architecture.md'] = files['docs/architecture/system-architecture.md'].split('\n').slice(1).join('\n');
    withFixture(files, (root) => expect(verifyValidationCadence({ root }).failures).toEqual([]));
    classify(['tests/playwright/smoke/example.spec.ts'], ['ui', 'browser'], { workflow: stringify(workflow) });
    aggregate({ BACKEND_E2E_APPLIES: 'true', BACKEND_E2E_RESULT: 'failure', expectedStatus: 1 }, stringify(workflow));
  });

  it('rejects backend E2E cached Node setup before checkout even when both precede root install', () => {
    const workflow = parse(VALID_WORKFLOW);
    const steps = workflow.jobs['backend-e2e'].steps;
    [steps[0], steps[1]] = [steps[1], steps[0]];
    expectWorkflowFailure(stringify(workflow), 'backend-e2e must run checkout before cached Node setup');
  });

  it.each([
    ['routine-docs', 'npm ci', 'npm run validate:routine', null],
    ['backend-e2e', 'npm ci', 'npm run test:e2e', null],
    ['backend-jest-build', 'npm ci', 'npm test', null],
    ['browser-smoke', 'npm run web:test:e2e:install', 'npm run web:test:e2e:smoke', null],
    ['browser-smoke', 'npx playwright install-deps chromium', 'npm run web:test:e2e:smoke', 'Install Chromium host dependencies'],
  ])('rejects %s running %s after %s', (job, prerequisite, consumer, prerequisiteStepName) => {
    const workflow = parse(VALID_WORKFLOW);
    const steps = workflow.jobs[job].steps;
    const first = steps.findIndex((step) => prerequisiteStepName === null
      ? step.run === prerequisite : step.name === prerequisiteStepName);
    const second = steps.findIndex((step) => step.run === consumer);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(second).toBeGreaterThanOrEqual(0);
    expect(first).not.toBe(second);
    [steps[first], steps[second]] = [steps[second], steps[first]];
    expectWorkflowFailure(stringify(workflow), `${job} must run ${prerequisite} before ${consumer}`);
  });

  it('rejects install before Node setup', () => {
    const workflow = parse(VALID_WORKFLOW);
    const steps = workflow.jobs['backend-e2e'].steps;
    [steps[1], steps[2]] = [steps[2], steps[1]];
    expectWorkflowFailure(stringify(workflow), 'backend-e2e must run Node setup before npm ci');
  });

  it('rejects artifact upload before smoke', () => {
    const workflow = parse(VALID_WORKFLOW);
    const steps = workflow.jobs['browser-smoke'].steps;
    [steps[steps.length - 1], steps[steps.length - 2]] = [steps[steps.length - 2], steps[steps.length - 1]];
    expectWorkflowFailure(stringify(workflow), 'browser artifact upload must follow the browser smoke command');
  });
  it('passes when documented validation commands, workflow commands, dependency hygiene, and docs:verify sub-guards resolve', () => {
    withFixture(validFiles(), (root) => {
      const result = verifyValidationCadence({ root });
      expect(result.ok).toBe(true);
      expect(result.failures).toEqual([]);
      expect(result.requiredValidationScriptsChecked).toContain('package.json script web:test:operator-smoke');
      expect(result.requiredValidationScriptsChecked).toContain('package.json script audit:security');
      expect(result.requiredValidationScriptsChecked).toContain('package.json script deps:review');
      expect(result.validationWorkflowContractEntriesChecked).toContain('.github/workflows/validation.yml path-aware dependency audit gate');
      expect(result.workflowCommandsChecked).toContainEqual(expect.stringContaining('npm run validate:routine'));
      expect(result.workflowCommandsChecked).toContainEqual(expect.stringContaining('npm run audit:security'));
      expect(result.validationProfilesChecked).toContain('package.json profile validate:release');
      expect(result.exportConsumerCadenceEntriesChecked).toContain('package.json singular lint import-boundary delegation');
      expect(result.canonicalWebTestNamespaceEntriesChecked).toContain('package.json singular canonical web-test namespace');
      expect(result.runtimeEngineEntriesChecked).toContain('package.json engines');
      expect(result.runtimeEngineEntriesChecked).toContain('web/package.json engines');
      expect(result.docsVerifyEntriesChecked).toContain('scripts/docs-verify.sh:4 node-script scripts/check-existing.js');
      expect(result.failClosedJestGateEntriesChecked).toContain('package.json script test');
      expect(result.terminalChildJestContractEntriesChecked).toContain('package.json exact ordinary Jest ignore array');
      expect(PACKAGE_JSON).toContain('app-terminal-child-process\\\\.test\\\\.ts$');
      expect(JSON.parse(PACKAGE_JSON).jest.testPathIgnorePatterns).toContain(TERMINAL_CHILD_IGNORE_REGEX);
    });
  });

  describe('export-consumer cadence mutations', () => {
    it.each([
      ['drops the validate:routine edge', PACKAGE_SCRIPTS['validate:routine'].replace(' && npm run check:export-consumers', '')],
      ['drops routine architecture coverage', PACKAGE_SCRIPTS['validate:routine'].replace(' && npm run test:direct -- --runInBand tests/architecture', '')],
      ['duplicates the routine docs gate', `${PACKAGE_SCRIPTS['validate:routine']} && npm run docs:verify`],
      ['breaks routine failure propagation', PACKAGE_SCRIPTS['validate:routine'].replace(' && ', ' ; ')],
    ])('rejects a package that %s', (_label, command) => {
      expectPackageFailure(packageJson({ scripts: { ...PACKAGE_SCRIPTS, 'validate:routine': command } }), 'validate:routine" must run each required command exactly once');
    });

    it.each([
      ['drops the lint edge', PACKAGE_SCRIPTS.lint.replace('npm run check:export-consumers && ', '')],
    ])('rejects a package that %s', (_label, command) => {
      expectPackageFailure(packageJson({ scripts: { ...PACKAGE_SCRIPTS, lint: command } }), 'lint" must invoke npm run check:export-consumers');
    });

    it('rejects a drifted checker script edge', () => {
      expectPackageFailure(packageJson({ scripts: { ...PACKAGE_SCRIPTS, 'check:export-consumers': 'node scripts/other.js' } }), 'check:export-consumers" must be exactly');
    });
  });

  describe('import-boundary command mutations', () => {
    it.each([
      ['drops the self-test', PACKAGE_SCRIPTS['test:import-boundaries'].replace('node scripts/check-import-boundaries.cjs --self-test && ', '')],
      ['drops the subprocess regressions', PACKAGE_SCRIPTS['test:import-boundaries'].replace('node --test tests/scripts/import-boundary-ratchet.test.cjs && ', '')],
      ['drops repository admission', PACKAGE_SCRIPTS['test:import-boundaries'].replace(' && node scripts/check-import-boundaries.cjs', '')],
      ['duplicates repository admission', `${PACKAGE_SCRIPTS['test:import-boundaries']} && node scripts/check-import-boundaries.cjs`],
      ['breaks failure propagation', PACKAGE_SCRIPTS['test:import-boundaries'].replace(' && ', ' ; ')],
    ])('rejects a focused command that %s', (_label, command) => {
      expectPackageFailure(packageJson({ scripts: { ...PACKAGE_SCRIPTS, 'test:import-boundaries': command } }), 'test:import-boundaries" must run the three required commands');
    });

    it('rejects lint without the focused delegation', () => {
      const lint = PACKAGE_SCRIPTS.lint.replace('npm run test:import-boundaries', 'node scripts/check-import-boundaries.cjs');
      expectPackageFailure(packageJson({ scripts: { ...PACKAGE_SCRIPTS, lint } }), 'must delegate exactly once');
    });

    it('rejects lint with a duplicate direct checker invocation', () => {
      const lint = PACKAGE_SCRIPTS.lint.replace('npm run test:import-boundaries', 'npm run test:import-boundaries && node scripts/check-import-boundaries.cjs');
      expectPackageFailure(packageJson({ scripts: { ...PACKAGE_SCRIPTS, lint } }), 'must delegate exactly once');
    });

  });

  describe('terminal-child Jest ownership mutations', () => {
    const ignoreMutations = [
      ['a missing ordinary exclusion', JEST_IGNORE_PATTERNS.slice(0, 2), 'ordinary terminal-child exclusion'],
      ['the revision-1 unescaped path-looking exclusion', [...JEST_IGNORE_PATTERNS.slice(0, 2), '<rootDir>/tests/boot/app-terminal-child-process.test.ts$'], 'ordinary terminal-child exclusion'],
      ['an exclusion without the end anchor', [...JEST_IGNORE_PATTERNS.slice(0, 2), String.raw`<rootDir>/tests/boot/app-terminal-child-process\.test\.ts`], 'ordinary terminal-child exclusion'],
      ['a boot-directory exclusion', [...JEST_IGNORE_PATTERNS.slice(0, 2), '<rootDir>/tests/boot/'], 'ordinary terminal-child exclusion'],
      ['a wildcard filename exclusion', [...JEST_IGNORE_PATTERNS.slice(0, 2), String.raw`<rootDir>/tests/boot/app-terminal-child-process.*`], 'ordinary terminal-child exclusion'],
      ['a broader exclusion alongside the canonical exclusion', [...JEST_IGNORE_PATTERNS, '<rootDir>/tests/boot/'], 'ordinary Jest ignore array'],
      ['a duplicate canonical exclusion', [...JEST_IGNORE_PATTERNS, TERMINAL_CHILD_IGNORE_REGEX], 'duplicate canonical entries'],
    ];

    it.each(ignoreMutations)('rejects %s', (_label, ignorePatterns, expected) => {
      expectPackageFailure(packageJson({ ignorePatterns }), expected);
    });

    const dedicatedMutations = [
      ['the old dedicated command without the cache flag', TERMINAL_CHILD_COMMAND.replace(' --no-compilation-cache', ''), 'script "test:terminal-child" must be exactly:'],
      ['a dropped dedicated path', TERMINAL_CHILD_COMMAND.replace(TERMINAL_CHILD_PATH, ''), 'positively own exactly'],
      ['a broadened dedicated path', TERMINAL_CHILD_COMMAND.replace(TERMINAL_CHILD_PATH, 'tests/boot/'), 'positively own exactly'],
      ['a dropped --runTestsByPath owner', TERMINAL_CHILD_COMMAND.replace('--runTestsByPath ', ''), 'through --runTestsByPath'],
      ['a dropped --runInBand serialization flag', TERMINAL_CHILD_COMMAND.replace('--runInBand ', ''), 'serialize its exact suite'],
      ['a dropped Playwright/E2E ignore override', TERMINAL_CHILD_COMMAND.replace(" --testPathIgnorePatterns='<rootDir>/tests/(playwright|e2e)/'", ''), 'override testPathIgnorePatterns'],
      ['a permissive no-tests flag', `${TERMINAL_CHILD_COMMAND} --passWithNoTests`, 'dedicated owner must fail'],
    ];

    it.each(dedicatedMutations)('rejects %s', (_label, command, expected) => {
      expectPackageFailure(packageJson({ scripts: { ...PACKAGE_SCRIPTS, 'test:terminal-child': command } }), expected);
    });

    const compositionMutations = [
      ['the ordinary phase', 'npm run test:terminal-child'],
      ['the terminal-child phase', 'npm run test:parallel'],
      ['the required phase order', 'npm run test:terminal-child && npm run test:parallel'],
      ['the isolated redaction phase', 'npm run test:parallel -- --maxWorkers=2 && npm run test:terminal-child'],
      ['the final terminal phase', 'npm run test:parallel -- --maxWorkers=2 && npm run test:redaction-progress'],
      ['the fixed worker limit', PACKAGE_SCRIPTS.test.replace(' -- --maxWorkers=2', '')],
      ['the exact worker count', PACKAGE_SCRIPTS.test.replace('--maxWorkers=2', '--maxWorkers=3')],
      ['short-circuiting', PACKAGE_SCRIPTS.test.replaceAll(' && ', '; ')],
      ['failure propagation', PACKAGE_SCRIPTS.test.replaceAll(' && ', ' || ')],
      ['single ordinary execution', PACKAGE_SCRIPTS.test.replace('npm run test:parallel -- --maxWorkers=2', 'npm run test:parallel -- --maxWorkers=2 && npm run test:parallel -- --maxWorkers=2')],
      ['single terminal execution', `${PACKAGE_SCRIPTS.test} && npm run test:terminal-child`],
      ['single redaction execution', PACKAGE_SCRIPTS.test.replace('npm run test:redaction-progress', 'npm run test:redaction-progress && npm run test:redaction-progress')],
      ['redaction before terminal', PACKAGE_SCRIPTS.test.replace('npm run test:redaction-progress && npm run test:terminal-child', 'npm run test:terminal-child && npm run test:redaction-progress')],
    ];

    it.each(compositionMutations)('rejects root composition without %s', (_label, test) => {
      expectPackageFailure(packageJson({ scripts: { ...PACKAGE_SCRIPTS, test } }), 'must compose exactly');
    });

    it('rejects the old ordinary Jest command without the cache flag', () => {
      expectPackageFailure(packageJson({ scripts: { ...PACKAGE_SCRIPTS, 'test:parallel': 'NODE_OPTIONS=--experimental-vm-modules jest' } }), 'script "test:parallel" must be exactly the ordinary parallel Jest command');
    });

    it('rejects serialization of the ordinary Jest phase', () => {
      expectPackageFailure(packageJson({ scripts: { ...PACKAGE_SCRIPTS, 'test:parallel': `${PACKAGE_SCRIPTS['test:parallel']} --runInBand` } }), 'must retain Jest default worker parallelism');
    });

    it('rejects positive terminal-child selection by the ordinary Jest phase', () => {
      expectPackageFailure(packageJson({ scripts: { ...PACKAGE_SCRIPTS, 'test:parallel': `${PACKAGE_SCRIPTS['test:parallel']} ${TERMINAL_CHILD_PATH}` } }), 'must not positively select');
    });

    it('rejects a second positive package owner for the terminal-child path', () => {
      expectPackageFailure(packageJson({ scripts: { ...PACKAGE_SCRIPTS, 'test:terminal-child-alias': TERMINAL_CHILD_COMMAND } }), 'exactly one positive package owner');
      expectPackageFailure(packageJson({ scripts: { ...PACKAGE_SCRIPTS, 'test:terminal-child': `${TERMINAL_CHILD_COMMAND} ${TERMINAL_CHILD_PATH}` } }), 'exactly one positive package owner');
    });

    it('rejects release invoking a backend Jest subphase independently', () => {
      const release = `${PACKAGE_SCRIPTS['validate:release']} && npm run test:terminal-child`;
      expectPackageFailure(packageJson({ scripts: { ...PACKAGE_SCRIPTS, 'validate:release': release } }), 'must invoke singular npm test exactly once');
    });

    it.each([
      ['omits npm test', PACKAGE_SCRIPTS['validate:release'].replace(' && npm test', '')],
      ['duplicates npm test', PACKAGE_SCRIPTS['validate:release'].replace('npm test', 'npm test && npm test')],
      ['invokes redaction independently', `${PACKAGE_SCRIPTS['validate:release']} && npm run test:redaction-progress`],
      ['invokes ordinary independently', `${PACKAGE_SCRIPTS['validate:release']} && npm run test:parallel`],
    ])('rejects release that %s', (_label, release) => {
      expectPackageFailure(packageJson({ scripts: { ...PACKAGE_SCRIPTS, 'validate:release': release } }), 'must invoke singular npm test exactly once');
    });

    it.each([
      ['missing', JEST_IGNORE_PATTERNS.slice(0, 3)],
      ['unescaped', [...JEST_IGNORE_PATTERNS.slice(0, 3), '<rootDir>/tests/utils/redaction-key-progress.test.ts$']],
      ['unanchored', [...JEST_IGNORE_PATTERNS.slice(0, 3), String.raw`<rootDir>/tests/utils/redaction-key-progress\.test\.ts`]],
      ['broad', [...JEST_IGNORE_PATTERNS, '<rootDir>/tests/utils/']],
      ['duplicate', [...JEST_IGNORE_PATTERNS, REDACTION_PROGRESS_IGNORE_REGEX]],
    ])('rejects %s redaction exclusion', (_label, ignorePatterns) => {
      expectPackageFailure(packageJson({ ignorePatterns }), 'ordinary Jest ignore array');
    });

    it.each([
      REDACTION_PROGRESS_COMMAND.replace(' --no-compilation-cache', ''),
      REDACTION_PROGRESS_COMMAND.replace(REDACTION_PROGRESS_PATH, ''),
      REDACTION_PROGRESS_COMMAND.replace(REDACTION_PROGRESS_PATH, 'tests/utils/'),
      REDACTION_PROGRESS_COMMAND.replace('--runTestsByPath ', ''),
      REDACTION_PROGRESS_COMMAND.replace('--runInBand ', ''),
      REDACTION_PROGRESS_COMMAND.replace(" --testPathIgnorePatterns='<rootDir>/tests/(playwright|e2e)/'", ''),
      `${REDACTION_PROGRESS_COMMAND} --passWithNoTests`,
      `${REDACTION_PROGRESS_COMMAND} ${REDACTION_PROGRESS_PATH}`,
    ])('rejects invalid redaction owner %s', (command) => {
      expectPackageFailure(packageJson({ scripts: { ...PACKAGE_SCRIPTS, 'test:redaction-progress': command } }), 'script "test:redaction-progress" must be exactly:');
    });

    it('rejects duplicate redaction owners and positive ordinary selection', () => {
      expectPackageFailure(packageJson({ scripts: { ...PACKAGE_SCRIPTS, alias: REDACTION_PROGRESS_COMMAND } }), 'exactly one positive package owner');
      expectPackageFailure(packageJson({ scripts: { ...PACKAGE_SCRIPTS, 'test:parallel': `${PACKAGE_SCRIPTS['test:parallel']} ${REDACTION_PROGRESS_PATH}` } }), 'must not positively select');
    });

    it.each([
      ['omits backend E2E', PACKAGE_SCRIPTS['validate:release'].replace(' && npm run test:e2e', '')],
      ['runs backend E2E twice', PACKAGE_SCRIPTS['validate:release'].replace('npm run test:e2e', 'npm run test:e2e && npm run test:e2e')],
    ])('rejects release when it %s', (_label, release) => {
      expectPackageFailure(packageJson({ scripts: { ...PACKAGE_SCRIPTS, 'validate:release': release } }), 'must invoke npm run test:e2e exactly once');
    });
  });

  it('fails clearly when root npm test uses --passWithNoTests', () => {
    const packageWithPermissiveTest = JSON.stringify({ engines: { node: '>=24 <25', npm: '>=10 <12' }, scripts: { ...PACKAGE_SCRIPTS, test: 'jest --passWithNoTests' } });
    withFixture(validFiles({ 'package.json': packageWithPermissiveTest }), (root) => {
      const result = verifyValidationCadence({ root });
      expect(result.ok).toBe(false);
      expect(result.failures).toContain('package.json script test must not use --passWithNoTests; root/release Jest gates must fail when no tests are discovered');
    });
  });

  it('fails clearly when package engines drift from the supported Node/npm range', () => {
    const packageWithNode20 = JSON.stringify({ engines: { node: '>=20 <21', npm: '>=10 <12' }, scripts: PACKAGE_SCRIPTS });
    withFixture(validFiles({ 'package.json': packageWithNode20 }), (root) => {
      const result = verifyValidationCadence({ root });
      expect(result.ok).toBe(false);
      expect(result.failures).toContain('package.json engines.node must be ">=24 <25" to match CI Node 24, but is ">=20 <21"');
    });
  });

  it('fails clearly when workflow permissions are broad', () => {
    const workflowWithBroadPermissions = VALID_WORKFLOW.replace('permissions:\n  contents: read', 'permissions: write-all');
    withFixture(validFiles({ '.github/workflows/validation.yml': workflowWithBroadPermissions }), (root) => {
      const result = verifyValidationCadence({ root });
      expect(result.ok).toBe(false);
      expect(result.failures).toContainEqual(expect.stringContaining('must not use broad workflow permissions; use least-privilege contents: read'));
    });
  });

  it('fails clearly when setup-node drifts from Node 24', () => {
    const workflowWithoutNode24 = VALID_WORKFLOW.replace('          node-version: 24', '          node-version: 20');
    withFixture(validFiles({ '.github/workflows/validation.yml': workflowWithoutNode24 }), (root) => {
      const result = verifyValidationCadence({ root });
      expect(result.ok).toBe(false);
      expect(result.failures).toContainEqual(expect.stringContaining('routine-docs must set up Node 24 with actions/setup-node@v4'));
    });
  });

  it('fails clearly when docs reference a stale npm validation command', () => {
    withFixture(validFiles({ 'README.md': '```bash\nnpm run docs:stale\nnpm run web:test:operator-smoke\n```\n' + VALID_PROFILE_DOCS }), (root) => {
      const result = verifyValidationCadence({ root });
      expect(result.ok).toBe(false);
      expect(result.failures).toContain('README.md: npm run docs:stale documents npm run docs:stale, but package.json has no "docs:stale" script');
    });
  });

  it('rejects a reintroduced package test:web alias independently of documentation', () => {
    const scripts = { ...PACKAGE_SCRIPTS, 'test:web:operator-smoke': 'npm run web:test:operator-smoke' };
    expectPackageFailure(packageJson({ scripts }), 'package.json must not define forbidden test:web* script keys: test:web:operator-smoke');
  });

  it.each([
    ['README.md', 'Current inline guidance: `npm run test:web:operator-smoke`.\n'],
    ['docs/architecture/system-architecture.md', '```bash\nnpm run test:web:operator-smoke\n```\n'],
  ])('rejects a documented test:web alias in %s without a package alias', (file, reference) => {
    const current = validFiles()[file];
    withFixture(validFiles({ [file]: `${current}\n${reference}` }), (root) => {
      const result = verifyValidationCadence({ root });
      expect(result.ok).toBe(false);
      expect(result.failures).toContainEqual(expect.stringMatching(new RegExp(`^${file.replaceAll('.', '\\.')}:\\d+ documents forbidden npm script namespace "test:web:operator-smoke"`)));
    });
  });

  it('fails clearly when dependency hygiene scripts are missing', () => {
    const { 'audit:security': _auditSecurity, ...scripts } = PACKAGE_SCRIPTS;
    withFixture(validFiles({ 'package.json': JSON.stringify({ engines: { node: '>=24 <25', npm: '>=10 <12' }, scripts }) }), (root) => {
      const result = verifyValidationCadence({ root });
      expect(result.ok).toBe(false);
      expect(result.failures).toContain('package.json is missing required validation script "audit:security" (combined dependency security gate)');
    });
  });

  it('fails clearly when dependency hygiene workflow job is missing', () => {
    const workflowWithoutJob = VALID_WORKFLOW.replace('  dependency-hygiene:', '  dependency-hygiene-removed:');
    withFixture(validFiles({ '.github/workflows/validation.yml': workflowWithoutJob }), (root) => {
      const result = verifyValidationCadence({ root });
      expect(result.ok).toBe(false);
      expect(result.failures).toContainEqual(expect.stringContaining('dependency-hygiene must depend exactly'));
    });
  });


  describe('structured YAML and exact trigger mutations', () => {
    const triggerBlock = 'on:\n  push:\n    branches:\n      - master\n';
    const triggerMutations = [
      ['malformed YAML', 'on: [', 'invalid YAML'],
      ['duplicate top-level on', `${triggerBlock}on:\n  push:\n    branches: [master]\n`, 'Map keys must be unique'],
      ['duplicate push', `on:\n  push:\n    branches: [master]\n  push:\n    branches: [master]\n`, 'Map keys must be unique'],
      ['duplicate branches', `on:\n  push:\n    branches: [master]\n    branches: [master]\n`, 'Map keys must be unique'],
      ['wrong branch', `on:\n  push:\n    branches: [main]\n`, 'exact push-only master trigger'],
      ['missing branch', `on:\n  push:\n    branches: []\n`, 'exact push-only master trigger'],
      ['extra branch', `on:\n  push:\n    branches: [master, release]\n`, 'exact push-only master trigger'],
      ['duplicate branch item', `on:\n  push:\n    branches: [master, master]\n`, 'exact push-only master trigger'],
      ['scalar on', `on: push\n`, 'exact push-only master trigger'],
      ['null on', `on:\n`, 'exact push-only master trigger'],
      ['list on', `on: [push]\n`, 'exact push-only master trigger'],
      ['scalar push', `on:\n  push: master\n`, 'exact push-only master trigger'],
      ['null push', `on:\n  push:\n`, 'exact push-only master trigger'],
      ['list push', `on:\n  push: [master]\n`, 'exact push-only master trigger'],
      ...['pull_request', 'workflow_dispatch', 'schedule'].map((event) => [`extra ${event} event`, `${triggerBlock}  ${event}:\n`, 'exact push-only master trigger']),
      ...['paths', 'paths-ignore', 'tags', 'tags-ignore', 'future-filter'].map((filter) => [`extra ${filter} push filter`, `on:\n  push:\n    branches: [master]\n    ${filter}: ['**']\n`, 'exact push-only master trigger']),
    ];

    it.each(triggerMutations)('rejects %s', (_label, replacement, expected) => {
      expectWorkflowFailure(mutateWorkflow(triggerBlock, replacement), expected);
    });
  });

  describe('classifier contract mutations', () => {
    const mutations = [
      ['event dispatch remnant', '          base=', '          echo pull_request\n          base=', 'obsolete event/backstop token pull_request'],
      ['push event-selection dispatch', '          base=', "          if [[ \"\${{ github.event_name }}\" == push ]]; then :; fi\n          base=", 'must not contain event-selection dispatch'],
      ['obsolete backstop', 'jobs:\n', 'jobs:\n  scheduled-release-backstop: {}\n', 'obsolete event/backstop token scheduled-release-backstop'],
    ];
    for (const output of ['backend', 'ui', 'browser', 'docs_only', 'package_or_workflow', 'run_all', 'summary']) {
      mutations.push([`${output} declared output`, `      ${output}: \${{ steps.classify.outputs.${output} }}\n`, '', 'publish exactly']);
    }

    it.each(mutations)('rejects mutation of %s', (_label, search, replacement, expected) => {
      expectWorkflowFailure(mutateWorkflow(search, replacement), expected);
    });
  });

  describe('complete aggregate mutations', () => {
    const pathJobs = PATH_JOBS;
    const mutations = [
      ...['classify-changes', 'routine-docs', ...pathJobs.map(([name]) => name)].map((name) => [`remove need ${name}`, `      - ${name}\n`, '', 'needs must contain exactly']),
      ...['classify-changes', 'routine-docs', ...pathJobs.map(([name]) => name)].map((name) => [`rename need ${name}`, `      - ${name}\n`, `      - ${name}-renamed\n`, 'needs must contain exactly']),
      ['extra need', '      - dependency-hygiene\n', '      - dependency-hygiene\n      - extra-job\n', 'needs must contain exactly'],
      ['always', '    if: \${{ always() }}', '    if: \${{ success() }}', 'must retain if'],
      ['classifier result', '          CLASSIFIER_RESULT: \${{ needs.classify-changes.result }}', '          CLASSIFIER_RESULT: wrong', 'CLASSIFIER_RESULT must be exactly'],
      ['routine result', '          ROUTINE_RESULT: \${{ needs.routine-docs.result }}', '          ROUTINE_RESULT: wrong', 'ROUTINE_RESULT must be exactly'],
      ['classifier summary ref', '          CLASSIFIER_SUMMARY: \${{ needs.classify-changes.outputs.summary }}', '          CLASSIFIER_SUMMARY: wrong', 'CLASSIFIER_SUMMARY must be exactly'],
      ['obsolete event state', '          CLASSIFIER_RESULT:', '          EVENT_NAME: pull_request\n          CLASSIFIER_RESULT:', 'obsolete event/backstop token pull_request'],
    ];
    for (const [job, prefix] of pathJobs) {
      mutations.push(
        [`${job} result env`, `          ${prefix}_RESULT: \${{ needs.${job}.result }}`, `          ${prefix}_RESULT: wrong`, `${prefix}_RESULT must be exactly`],
        [`${job} applies env`, `          ${prefix}_APPLIES:`, `          ${prefix}_APPLIES: \${{ false }} #`, `${prefix}_APPLIES must match`],
      );
    }
    mutations.push(
      ['browser schedule exclusion', '          BROWSER_APPLIES:', "          BROWSER_APPLIES: \${{ github.event_name != 'schedule' &&", 'obsolete event/backstop token schedule'],
      ['dependency schedule alternative', '          DEPENDENCY_APPLIES:', "          DEPENDENCY_APPLIES: \${{ github.event_name == 'schedule' ||", 'obsolete event/backstop token schedule'],
    );

    it.each(mutations)('rejects mutation of %s', (_label, search, replacement, expected) => {
      expectWorkflowFailure(mutateWorkflow(search, replacement), expected);
    });

    it.each(PATH_JOBS)('rejects mutation of %s classifier dependency', (job) => {
      const workflow = parse(VALID_WORKFLOW);
      workflow.jobs[job].needs = 'routine-docs';
      expectWorkflowFailure(stringify(workflow), 'must depend exactly');
    });

    it.each(PATH_JOBS)('rejects mutation of %s job applicability', (job) => {
      const workflow = parse(VALID_WORKFLOW);
      workflow.jobs[job].if = '${{ false }}';
      expectWorkflowFailure(stringify(workflow), 'must use exact push path applicability');
    });
  });

  describe('routine job command mutations', () => {
    const routineMutations = [
      ['omitted routine web install', '      - name: Install dependencies\n        run: npm ci\n\n      - name: Install web dependencies\n        run: cd web && npm ci\n\n      - name: Routine validation profile', '      - name: Install dependencies\n        run: npm ci\n\n      - name: Routine validation profile', 'routine-docs must run cd web && npm ci'],
      ['misordered routine web install', '      - name: Install web dependencies\n        run: cd web && npm ci\n\n      - name: Routine validation profile\n        run: npm run validate:routine', '      - name: Routine validation profile\n        run: npm run validate:routine\n\n      - name: Install web dependencies\n        run: cd web && npm ci', 'routine-docs must run cd web && npm ci before npm run validate:routine'],
    ];

    it.each(routineMutations)('rejects %s', (_label, search, replacement, expected) => {
      expectWorkflowFailure(mutateWorkflow(search, replacement), expected);
    });
  });

  describe('backend, browser, artifact, and Playwright ownership mutations', () => {
    const nativeProvisioning = `      - name: Set up qualified native-test Node.js
        uses: actions/setup-node@v4
        with:
          node-version: '24.22.0'

      - name: Set up isolated native-test Python
        uses: actions/setup-python@v5
        with:
          python-version: '3.14.4'

      - name: Set isolated quality paths
        shell: bash
        run: |
          printf 'SAIVAGE_QUALITY_NATIVE_ROOT=%s/saivage-quality-native\\nSAIVAGE_QUALITY_TEST_SCRATCH=%s\\n' "$RUNNER_TEMP" "$RUNNER_TEMP" >> "$GITHUB_ENV"

      - name: Provision exact isolated quality prerequisites
        shell: bash
        run: |
          /usr/bin/timeout -k 10s 600s bash -c 'bash tests/tools/quality-native/provision.sh "$SAIVAGE_QUALITY_NATIVE_ROOT"'

`;
    const workflowMutations = [
      ['omitted backend web install', `      - name: Install web dependencies\n        run: cd web && npm ci\n\n${nativeProvisioning}      - name: Build project`, `${nativeProvisioning}      - name: Build project`, 'backend-jest-build must run cd web && npm ci'],
      ['misordered backend web install', `      - name: Install web dependencies\n        run: cd web && npm ci\n\n${nativeProvisioning}      - name: Build project\n        run: npm run build`, `${nativeProvisioning}      - name: Build project\n        run: npm run build\n\n      - name: Install web dependencies\n        run: cd web && npm ci`, 'backend-jest-build must run cd web && npm ci before npm run build'],
      ['omitted backend E2E command', '      - name: Backend E2E suite\n        run: npm run test:e2e\n', '', 'backend-e2e must run npm run test:e2e'],
      ['changed browser install command', '        run: npm run web:test:e2e:install', '        run: playwright install chromium', 'browser-smoke must run npm run web:test:e2e:install'],
      ['live suite enters CI', '        run: npm run web:test:e2e:smoke', '        run: npm run web:test:e2e:smoke && npm run web:test:live-getrich-v2', 'must exclude the external live GetRich v2 suite'],
      ['wrong artifact condition', '        if: ${{ failure() || cancelled() }}', '        if: ${{ failure() }}', 'condition must be exactly failure() || cancelled()'],
      ['wrong artifact path', '            tmp/playwright-results', '            tmp/other-results', 'upload paths must be exactly'],
    ];

    it.each(workflowMutations)('rejects %s', (_label, search, replacement, expected) => {
      expectWorkflowFailure(mutateWorkflow(search, replacement), expected);
    });

    it('rejects a Playwright spec outside every positive owner', () => {
      withFixture(validFiles({ 'tests/playwright/unowned.spec.ts': 'test();\n' }), (root) => {
        const result = verifyValidationCadence({ root });
        expect(result.failures).toContainEqual(expect.stringContaining('has no positive suite owner'));
      });
    });

    it('rejects broad Playwright discovery instead of exact command-to-config mapping', () => {
      const scripts = { ...PACKAGE_SCRIPTS, 'web:test:e2e:preview-smoke': 'playwright test -c tests/playwright' };
      withFixture(validFiles({ 'package.json': JSON.stringify({ engines: { node: '>=24 <25', npm: '>=10 <12' }, scripts }) }), (root) => {
        const result = verifyValidationCadence({ root });
        expect(result.failures).toContainEqual(expect.stringContaining('must map exactly'));
      });
    });

    it('rejects a config that broadens discovery outside its positive owner', () => {
      withFixture(validFiles({ 'tests/playwright/smoke/playwright.config.ts': "testDir: '..'\ntestMatch: /.*\\.spec\\.ts/\n" }), (root) => {
        const result = verifyValidationCadence({ root });
        expect(result.failures).toContainEqual(expect.stringContaining('must positively own its exact directory'));
      });
    });

    it('rejects a missing positive owner command', () => {
      const { 'web:test:e2e:browser-client-smoke': _missing, ...scripts } = PACKAGE_SCRIPTS;
      withFixture(validFiles({ 'package.json': JSON.stringify({ engines: { node: '>=24 <25', npm: '>=10 <12' }, scripts }) }), (root) => {
        const result = verifyValidationCadence({ root });
        expect(result.failures).toContainEqual(expect.stringContaining('web:test:e2e:browser-client-smoke'));
      });
    });

    it('rejects a composite smoke that drops a self-contained owner', () => {
      const scripts = { ...PACKAGE_SCRIPTS, 'web:test:e2e:smoke': 'npm run web:test:e2e:preview-smoke' };
      withFixture(validFiles({ 'package.json': JSON.stringify({ engines: { node: '>=24 <25', npm: '>=10 <12' }, scripts }) }), (root) => {
        const result = verifyValidationCadence({ root });
        expect(result.failures).toContainEqual(expect.stringContaining('must compose exactly the three self-contained profiles'));
      });
    });

    it('rejects the live profile entering the composite smoke', () => {
      const scripts = { ...PACKAGE_SCRIPTS, 'web:test:e2e:smoke': 'npm run web:test:e2e:preview-smoke && npm run web:test:e2e:browser-client-smoke && npm run web:test:live-getrich-v2' };
      withFixture(validFiles({ 'package.json': JSON.stringify({ engines: { node: '>=24 <25', npm: '>=10 <12' }, scripts }) }), (root) => {
        const result = verifyValidationCadence({ root });
        expect(result.failures).toContainEqual(expect.stringContaining('must exclude the external live GetRich v2 suite'));
      });
    });

    it('does not exempt a newly reintroduced retired live spec from positive ownership', () => {
      withFixture(validFiles({ 'tests/playwright/live-getrich-v2/unowned.spec.ts': 'test();\n' }), (root) => {
        expect(verifyValidationCadence({ root }).failures).toContain('Playwright spec tests/playwright/live-getrich-v2/unowned.spec.ts has no positive suite owner');
      });
    });

    it('checks Playwright paths in the validation reference', () => {
      withFixture(validFiles({ 'docs/validation.md': 'npm run test:terminal-child\n`tests/playwright/deleted.spec.ts`\n' }), (root) => {
        expect(verifyValidationCadence({ root }).failures).toContain('docs/validation.md references nonexistent Playwright path tests/playwright/deleted.spec.ts');
      });
    });


    it('rejects a deleted pre-move README spec path', () => {
      const readme = validFiles()['README.md'].replace('tests/playwright/smoke/preview.spec.ts', 'tests/playwright/preview.spec.ts');
      withFixture(validFiles({ 'README.md': readme }), (root) => {
        const result = verifyValidationCadence({ root });
        expect(result.failures).toContainEqual(expect.stringContaining('references nonexistent Playwright path tests/playwright/preview.spec.ts'));
      });
    });

  });

  it.each([
    ['combined smoke instead of browser tests', 'npm run web:typecheck && npm run web:test && npm run web:test:operator-smoke'],
    ['extra combined smoke', `${PACKAGE_SCRIPTS['validate:ui']} && npm run web:test:operator-smoke`],
    ['missing full Vitest', 'npm run web:typecheck && npm run web:test:operator-browser'],
  ])('rejects validate:ui with %s', (_reason, command) => {
    expectPackageFailure(packageJson({ scripts: { ...PACKAGE_SCRIPTS, 'validate:ui': command } }),
      'profile "validate:ui" must run only these commands exactly once each: npm run web:typecheck && npm run web:test && npm run web:test:operator-browser');
  });

  it.each([
    ['wrong cockpit test', PACKAGE_SCRIPTS['web:test:operator-smoke'].replace('operator-cockpit-smoke.test.ts', 'dashboard-view.test.ts')],
    ['missing browser delegation', 'cd web && npx vitest run src/__tests__/operator-cockpit-smoke.test.ts && cd ..'],
  ])('rejects operator smoke with %s', (_reason, command) => {
    expectPackageFailure(packageJson({ scripts: { ...PACKAGE_SCRIPTS, 'web:test:operator-smoke': command } }),
      `script "web:test:operator-smoke" must run ${PACKAGE_SCRIPTS['web:test:operator-smoke']}, but is currently: ${command}`);
  });

  it('requires the shared operator browser script', () => {
    expectPackageFailure(packageJson({ scripts: { ...PACKAGE_SCRIPTS, 'web:test:operator-browser': undefined } }),
      'missing required validation script "web:test:operator-browser"');
  });

  it('rejects unfiltered preview discovery for operator browser tests', () => {
    const scripts = { ...PACKAGE_SCRIPTS, 'web:test:operator-browser': 'npx playwright test -c tests/playwright/smoke/playwright.config.ts' };
    expectPackageFailure(packageJson({ scripts }),
      'script "web:test:operator-browser" must run npx playwright test -c tests/playwright/smoke/playwright.config.ts tests/playwright/smoke/');
  });
});
