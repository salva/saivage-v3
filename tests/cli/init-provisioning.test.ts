import { describe, expect, it, jest } from '@jest/globals';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { parse, stringify } from 'yaml';
import { materializeSystemTemplate, resolveSystemTemplate } from '../../src/config/system-templates/registry.js';
import { createResolvedConfigAuthority } from '../../src/config/resolved-config-authority.js';
import { readCard } from '../../src/persistence/card-files.js';
import { readCurrentAuthoredRecord } from '../../src/persistence/authored-record-files.js';
import { readConversationCatalog } from '../../src/persistence/conversation-file.js';
import { cardConversationVersionIndexFile, globalAgentConversationVersionIndexFile } from '../../src/persistence/layout.js';
import { cardAgentSessionId, globalAgentSessionId } from '../../src/schemas/index.js';
import { SAIVAGE_VERSION } from '../../src/version.js';
import { compileProjectWorkflows } from '../../src/runtime/card-process/card-process-config.js';

const cli = resolve('src/cli.ts');
const loader = createRequire(import.meta.url).resolve('tsx');
jest.setTimeout(120000);
const freshPlanner = { candidates: ['gpt-6.3-astra'], temperature: 0.7, max_tokens: 4096 };

function init(root: string, args: string[] = []) {
  return spawnSync(process.execPath, ['--import', loader, cli, 'init', ...args], {
    cwd: root, encoding: 'utf8', timeout: 30000,
  });
}
const values = ['--git-delivery-branch', 'main', '--git-private-ref-namespace', 'refs/saivage/example',
  '--git-source-roots', '["."]', '--git-excluded-paths', '[".git",".saivage"]'];
function promptFiles(root:string):string[] {
  return readdirSync(root,{withFileTypes:true}).flatMap(entry=>{
    const path=join(root,entry.name);
    return entry.isDirectory()?promptFiles(path):[path];
  }).sort();
}

function customizeGuidance(root: string) {
  const path = join(root, '.saivage/config/prompts/fragments/_shared/project-guidance-common.md');
  const bytes = Buffer.concat([readFileSync(path), Buffer.from('\n\n')]);
  writeFileSync(path, bytes);
  return { path, bytes };
}

function checkLeanRoutes(workflows: ReturnType<typeof compileProjectWorkflows>, revise: 'plan' | 'manage') {
  for (const type of ['project', 'goal']) {
    const process = workflows.cardTypes.get(type)!;
    const challenge = process.states.get('node:design-review')!;
    if (challenge.kind !== 'node') throw new Error(type);
    expect(challenge.on.get('result:revise')!.targetStateId).toBe(`node:${revise}`);
    expect(challenge.on.get('result:approved')!.targetStateId).toBe('node:manage');
  }
}

function checkInstallation(root: string, profile: 'classic-typed' | 'classic-git') {
  const template = resolveSystemTemplate(profile);
  const installed = join(root, '.saivage/config/prompts');
  const source = promptFiles(template.promptRoot);
  const destinations = source.map(path => join(installed, path.slice(template.promptRoot.length)));
  expect(promptFiles(installed)).toEqual(destinations);
  source.forEach((path, i) => expect(readFileSync(destinations[i]!)).toEqual(readFileSync(path)));
  expect(JSON.parse(readFileSync(join(root, '.saivage/config/template.json'), 'utf8')))
    .toEqual({ template: profile, saivage_version: SAIVAGE_VERSION });
  const { workflows } = createResolvedConfigAuthority({
    path: join(root, '.saivage/saivage.yaml'), projectRoot: root, interpolationEnvironment: {},
  }).loadEffective();
  const project = readCard(root, 'project')!;
  const { name, format, schema, bootstrap, declared } = workflows.cardTypes.get('project')!.bootstrapRecord;
  expect(readCurrentAuthoredRecord(root, project, { filename: name, format, schema, bootstrap, declared })?.accepted?.content).toMatch(/\S/);
  for (const agent of ['planner', 'reviewer', 'executor', 'manager', 'design-reviewer']) {
    const required = ['planner', 'reviewer'].includes(agent) || (agent === 'executor' && profile === 'classic-git');
    expect(existsSync(cardConversationVersionIndexFile(root, 'project', agent))).toBe(required);
    if (required) expect(readConversationCatalog(root, cardAgentSessionId(agent, 'project')).versions).toEqual([]);
  }
  expect(readConversationCatalog(root, globalAgentSessionId('analyst')).versions).toEqual([]);
  expect(existsSync(globalAgentConversationVersionIndexFile(root, 'oversight'))).toBe(false);
}

describe('init provisioning before-effects admission', () => {
  it.each(['classic', 'paad-typed', 'newloop', 'newloop2'])('rejects retired %s even with matching provenance', profile => {
    const root = mkdtempSync(join(tmpdir(), 'init-retired-'));
    const path = join(root, '.saivage/saivage.yaml');
    const marker = join(root, '.saivage/config/template.json');
    const yaml = stringify(resolveSystemTemplate('lean').config);
    const metadata = JSON.stringify({ template: profile, saivage_version: SAIVAGE_VERSION });
    for (const retained of [false, true]) {
      if (retained) {
        mkdirSync(join(root, '.saivage/config'), { recursive: true });
        writeFileSync(path, yaml);
        writeFileSync(marker, metadata);
      }
      const result = init(root, ['--profile', profile]);
      expect(result.status).toBe(1);
      expect(result.stdout).toBe('');
      expect(result.stderr).toContain(`Unknown template '${profile}'. Available templates: lean, classic-typed, classic-git.`);
      expect(existsSync(path)).toBe(retained);
      expect(existsSync(marker)).toBe(retained);
      for (const item of ['project.json','cards','agents','config/prompts'])
        expect(existsSync(join(root, '.saivage', item))).toBe(false);
    }
    expect(init(root).status).toBe(0);
    expect(readFileSync(path, 'utf8')).toBe(yaml);
    expect(readFileSync(marker, 'utf8')).toBe(metadata);
    expect(existsSync(join(root, '.saivage/config/prompts'))).toBe(false);
  });

  it.each([undefined, '{"template":"lean"}'])('requires strict provenance only for explicit selection (%s)', metadata => {
    const root = mkdtempSync(join(tmpdir(), 'init-marker-'));
    mkdirSync(join(root, '.saivage/config'), { recursive: true });
    const path = join(root, '.saivage/saivage.yaml');
    const marker = join(root, '.saivage/config/template.json');
    const yaml = stringify(resolveSystemTemplate('lean').config);
    writeFileSync(path, yaml);
    if (metadata) writeFileSync(marker, metadata);
    const result = init(root, ['--profile', 'lean']);
    expect(result.status).toBe(1);
    if (!metadata) expect(result.stderr).toContain('without template selection metadata');
    for (const item of ['project.json','cards','agents','config/prompts'])
      expect(existsSync(join(root, '.saivage', item))).toBe(false);
    expect(init(root).status).toBe(0);
    expect(existsSync(marker)).toBe(Boolean(metadata));
    if (metadata) expect(readFileSync(marker, 'utf8')).toBe(metadata);
    expect(readFileSync(path, 'utf8')).toBe(yaml);
  });
  it.each([false,true])('bootstraps Lean (explicit=%s) from the installed closure and refuses a missing unvisited design session', explicit => {
    const root = mkdtempSync(join(tmpdir(), 'init-lean-'));
    const result = init(root, explicit ? ['--profile', 'lean'] : []);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(`Project layout initialized at ${root}\nConfiguration materialized from template lean\n`);
    const template = resolveSystemTemplate('lean');
    const path = join(root, '.saivage/saivage.yaml');
    expect(parse(readFileSync(path, 'utf8'))).toEqual(template.config);
    expect(JSON.parse(readFileSync(join(root, '.saivage/config/template.json'), 'utf8')))
      .toEqual({ template: 'lean', saivage_version: SAIVAGE_VERSION });
    const effective = createResolvedConfigAuthority({ path, projectRoot: root, interpolationEnvironment: {} }).loadEffective();
    const observed = new Set<string>();
    const workflows = compileProjectWorkflows(effective.config, {
      projectRoot: root, artifactObserver: artifact => observed.add(artifact.path),
    });
    const installed = join(root, '.saivage/config/prompts');
    checkLeanRoutes(workflows, 'manage');
    expect([...observed].sort()).toEqual(promptFiles(installed));
    for (const file of observed)
      expect(readFileSync(file, 'utf8')).toBe(readFileSync(join(template.promptRoot, file.slice(installed.length)), 'utf8'));
    const project = readCard(root, 'project')!;
    expect(project).toMatchObject({ id: 'project', type: 'project', lifecycle: { status: 'backlog' } });
    const { name, format, schema, bootstrap, declared } = workflows.cardTypes.get('project')!.bootstrapRecord;
    const brief = readCurrentAuthoredRecord(root, project, { filename: name, format, schema, bootstrap, declared });
    expect(brief?.accepted?.content).toMatch(/\S/);
    const sessions = [globalAgentSessionId('analyst'), ...['planner', 'design-reviewer', 'manager', 'reviewer']
      .map(agent => cardAgentSessionId(agent, 'project'))];
    for (const sessionId of sessions)
      expect(readConversationCatalog(root, sessionId)).toMatchObject({ sessionId, versions: [] });
    expect(existsSync(globalAgentConversationVersionIndexFile(root, 'oversight'))).toBe(false);
    expect(existsSync(cardConversationVersionIndexFile(root, 'project', 'executor'))).toBe(false);
    const required = cardConversationVersionIndexFile(root, 'project', 'design-reviewer');
    unlinkSync(required);
    const refused = init(root);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain("Required conversation index for current configured session 'agent:design-reviewer:project' is missing");
    expect(existsSync(required)).toBe(false);
  });
  it('materializes and bootstraps the complete typed template through explicit public init',()=>{
    const root=mkdtempSync(join(tmpdir(),'init-default-'));
    const result=init(root,['--profile','classic-typed']);
    if(result.status!==0)throw new Error(result.stderr);
    expect(result.stdout).toBe(`Project layout initialized at ${root}\nConfiguration materialized from template classic-typed\n`);
    const configPath=join(root,'.saivage/saivage.yaml');
    const config=parse(readFileSync(configPath,'utf8'));
    checkInstallation(root, 'classic-typed');
    const typed = resolveSystemTemplate('classic-typed').config;
    expect(config.agents.reviewer.project_descendant_delivery).toBe('on_demand');
    expect(config.card_types).toEqual(typed.card_types);
    expect(config.models).toEqual(typed.models);
    expect(config.models.routes.planner).toEqual(freshPlanner);
    for (const route of Object.values(config.models.routes)) expect(route).not.toHaveProperty('reasoning_effort');
    expect(config.compaction.summarizer_candidate).toEqual(typed.compaction.summarizer_candidate);
    expect(config.providers).toEqual({});
    expect(config.git_workflow?.enabled??false).toBe(false);
    expect(JSON.parse(readFileSync(join(root,'.saivage/config/template.json'),'utf8')).template).toBe('classic-typed');
    expect(readFileSync(join(root,'.saivage/config/prompts/process/_shared/changed-record-with-body.md'),'utf8')).toContain('{{recordDataOrWrite}}');
    const observed:string[]=[];
    const effective=createResolvedConfigAuthority({path:configPath,projectRoot:root,interpolationEnvironment:{}}).loadEffective();
    const workflows=compileProjectWorkflows(effective.config,{projectRoot:root,artifactObserver:artifact=>observed.push(artifact.path)});
    expect(workflows.cardTypes.get('code')!.states.has('node:red')).toBe(true);
    expect(workflows.cardTypes.get('test')!.states.has('node:diagnose')).toBe(true);
    expect(workflows.cardTypes.get('architecture')!.states.has('node:component-review')).toBe(true);
    expect([...new Set(observed)].sort()).toEqual(promptFiles(join(root,'.saivage/config/prompts')));
    expect(readCard(root,'project')).toMatchObject({id:'project',type:'project'});
  });
  it('materializes the real native bundle, commissions without precreated refs and does not replay retained init', () => {
    const root = mkdtempSync(join(tmpdir(), 'init-native-public-'));
    const env = {...process.env, GIT_AUTHOR_NAME:'Fixture', GIT_AUTHOR_EMAIL:'fixture@example.invalid',
      GIT_COMMITTER_NAME:'Fixture', GIT_COMMITTER_EMAIL:'fixture@example.invalid'};
    const git = (...args:string[]) => {
      const result = spawnSync('git', args, {cwd:root,env,encoding:'utf8',timeout:10000});
      if (result.status !== 0) throw new Error(`Fixture Git ${args[0]} failed: ${result.stderr}`);
      return result.stdout.trim();
    };
    git('init','-b','main');
    writeFileSync(join(root,'.gitignore'),'.saivage/\n');
    writeFileSync(join(root,'source.txt'),'Original delivery source.\n');
    git('add','--all'); git('commit','-m','Initial fixture source');
    const beforeTip = git('rev-parse','HEAD');
    const result = init(root, ['--profile','classic-git',...values]);
    if (result.status !== 0) throw new Error(result.stderr);
    expect(result.stdout).toBe(`Project layout initialized at ${root}\nConfiguration materialized from template classic-git\n`);
    expect(git('branch','--show-current')).toBe('main');
    expect(git('rev-parse','HEAD')).toBe(beforeTip);
    expect(git('status','--porcelain')).toBe('');
    const paths = ['saivage.yaml','config/template.json','cards/project/card-head.json','cards/project/records/executions.jsonl']
      .map(path => join(root,'.saivage',path));
    const before = paths.map(path => readFileSync(path));
    expect(parse(before[0]!.toString()).models.routes.planner).toEqual(freshPlanner);
    expect(before[1]!.toString()).toContain('classic-git');
    expect(before[3]!.toString()).toContain('"origin":"bootstrap"');
    expect(before[3]!.toString()).toContain('"commissioned"');
    checkInstallation(root, 'classic-git');
    const refs = git('show-ref');
    const guidance = customizeGuidance(root);
    expect(init(root).status).toBe(0);
    expect(init(root,values).status).toBe(0);
    const retained = init(root, ['--profile','classic-git',...values]);
    if (retained.status !== 0) throw new Error(retained.stderr);
    expect(paths.map(path => readFileSync(path))).toEqual(before);
    const mismatched = [...values]; mismatched[1] = 'other-delivery';
    expect(init(root,mismatched).stderr).toContain('conflicts with the existing source policy');
    expect(paths.map(path => readFileSync(path))).toEqual(before);
    expect(git('show-ref')).toBe(refs);
    expect(readFileSync(guidance.path)).toEqual(guidance.bytes);
  });
  it.each([
    {
      exclusions: ['.saivage', '.git'],
      diagnostic: 'Native provisioning conflicts with the existing source policy.',
    },
    {
      exclusions: ['.git'],
      diagnostic: 'Configuration workflow compilation failed.',
    },
  ])('refuses retained exclusions $exclusions before bootstrap', ({ exclusions, diagnostic }) => {
    const root = mkdtempSync(join(tmpdir(), 'init-native-retained-'));
    const directory = join(root, '.saivage');
    mkdirSync(directory);
    const configPath = join(directory, 'saivage.yaml');
    const config = materializeSystemTemplate(resolveSystemTemplate('classic-git'), {
      delivery_branch: 'main',
      private_ref_namespace: 'refs/saivage/example',
      source_roots: ['.'],
      excluded_paths: ['.git', '.saivage'],
    });
    if (!config.git_workflow?.enabled) throw new Error('Expected native Git workflow.');
    config.git_workflow.excluded_paths = exclusions;
    const before = Buffer.from(stringify(config));
    writeFileSync(configPath, before);

    const result = init(root, values);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(diagnostic);
    expect(readFileSync(configPath).equals(before)).toBe(true);
    for (const path of ['project.json', 'cards', 'agents'])
      expect(existsSync(join(directory, path))).toBe(false);
  });
  it.each(['classic-typed', 'lean'])('preserves existing %s selection without default reselection and refuses explicit profile conflicts', (profile) => {
    const root = mkdtempSync(join(tmpdir(), 'init-profile-'));
    expect(init(root, ['--profile', profile]).status).toBe(0);
    const configPath = join(root, '.saivage/saivage.yaml');
    const config = parse(readFileSync(configPath, 'utf8'));
    expect(config.models.routes.planner).toEqual(freshPlanner);
    delete config.agents.reviewer.project_descendant_delivery;
    config.models.routes.planner.candidates = ['operator-planner'];
    const host = join(root, '.saivage/config/prompts/process/_shared/design-review.md');
    if (profile === 'lean') {
      for (const type of ['project', 'goal'])
        config.card_types[type].workflow.nodes['design-review'].edges.revise.target.node = 'plan';
      writeFileSync(host, readFileSync(host, 'utf8').replace(' ', '   '));
    }
    writeFileSync(configPath, stringify(config));
    const metadata = join(root, '.saivage/config/template.json');
    const head = join(root, '.saivage/cards/project/card-head.json');
    const paths=[configPath, metadata, head,...promptFiles(join(root,'.saivage/config/prompts'))];
    customizeGuidance(root);
    const before = paths.map(path => readFileSync(path));
    expect(before[1]!.toString()).toContain(profile);
    expect(init(root).status).toBe(0);
    expect(paths.map(path => readFileSync(path))).toEqual(before);
    expect(init(root,['--profile',profile]).status).toBe(0);
    expect(paths.map(path => readFileSync(path))).toEqual(before);
    const conflict = init(root, ['--profile', profile==='lean'?'classic-typed':'lean']);
    expect(conflict.status).toBe(1);
    expect(conflict.stderr).toContain('conflicts with the existing template selection');
    expect(paths.map(path => readFileSync(path))).toEqual(before);
    const native = init(root, values);
    expect(native.status).toBe(1);
    expect(native.stderr).toContain('existing OFF configuration');
    expect(paths.map(path => readFileSync(path))).toEqual(before);
    if (profile === 'lean') {
      const load = (path: string) => createResolvedConfigAuthority({
        path, projectRoot: root, interpolationEnvironment: {},
      }).loadEffective().workflows;
      const retained = load(configPath);
      checkLeanRoutes(retained, 'plan');
      const local = readFileSync(host, 'utf8');
      expect(local).not.toBe(readFileSync(join(resolveSystemTemplate('lean').promptRoot, 'process/_shared/design-review.md'), 'utf8'));
      for (const type of ['project', 'goal']) {
        const selected = [...retained.cardTypes.get(type)!.processPrompts.values()]
          .find(prompt => prompt.reference === 'design-review');
        expect(selected).toMatchObject({ path: host, source: 'override-shared' });
        expect(selected!.text.trim()).toBe(local.trim());
      }
      delete config.card_types;
      const omitted = join(root, 'omitted.yaml');
      writeFileSync(omitted, stringify(config));
      checkLeanRoutes(load(omitted), 'manage');
    }
  });

  it.each([undefined,'classic-typed','lean'] as const)('compiles selected %s overrides before materializing any configuration or bundle prompts', (profile) => {
    const root = mkdtempSync(join(tmpdir(), 'init-invalid-prompt-'));
    const prompts = join(root, '.saivage/config/prompts/process/_shared');
    mkdirSync(prompts, { recursive: true });
    const path=join(prompts, profile === 'classic-typed' ? 'specialized-plan.md' : 'manage.md');
    writeFileSync(path, '');
    const result = init(root,profile?['--profile',profile]:[]);
    expect(result.status).toBe(1);
    expect(result.stderr.trim()).toBe('Fatal error: Configuration workflow compilation failed.');
    expect(result.stderr).not.toContain('must contain non-whitespace UTF-8 text');
    expect(existsSync(join(root, '.saivage/saivage.yaml'))).toBe(false);
    expect(existsSync(join(root, '.saivage/config/template.json'))).toBe(false);
    expect(existsSync(join(root, '.saivage/config/prompts/agents'))).toBe(false);
    expect(existsSync(join(root, '.saivage/cards'))).toBe(false);
    expect(promptFiles(join(root,'.saivage/config/prompts'))).toEqual([path]);
  });

  it.each(['classic-typed', 'lean'])('rejects native provisioning for fresh %s before materialization', profile => {
    const root = mkdtempSync(join(tmpdir(), `init-${profile}-off-`));
    const result = init(root, ['--profile', profile, ...values]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Native provisioning options cannot select an OFF profile');
    for (const path of ['saivage.yaml', 'config/template.json', 'config/prompts', 'cards']) expect(existsSync(join(root,'.saivage',path))).toBe(false);
  });

  it('does not invent fresh native defaults or reinterpret flags as OFF configuration', () => {
    for (const args of [['--profile', 'classic-git'], values]) {
      const root = mkdtempSync(join(tmpdir(), 'init-native-values-'));
      const result = init(root, args);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(args === values ? 'requires explicit --profile classic-git' : 'requires all four --git-*');
      expect(existsSync(join(root, '.saivage/saivage.yaml'))).toBe(false);
      expect(existsSync(join(root, '.saivage/config/template.json'))).toBe(false);
      expect(existsSync(join(root, '.saivage/cards'))).toBe(false);
    }
  });
});
