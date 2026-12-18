import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { scriptedWorkflowFixture, verdict, type Step } from './scripted-workflow-fixture.js';

export { selectedNode, verdict, type Step } from './scripted-workflow-fixture.js';

export function newloop2Fixture(
  initial: Step[] = [],
  projectBrief = 'Publish a concise accurate operating guide for the finite widget procedure. Complete functional acceptance and scoped structural assessment; no continuing work.',
) {
  const fixture = scriptedWorkflowFixture('newloop2', initial, projectBrief);
  return Object.assign(fixture, {
    child(type: string, parent = 'project', brief = `Finite ${type} assignment.`, _dependsOn?: string[]) {
      return fixture.cards.create({
        type,
        parent,
        title: `Useful ${type}`,
        bootstrap_content: brief,
        created_by: 'planner',
        bootstrap_author: { kind: 'agent', agent: 'planner' },
      });
    },
  });
}

export const author = (
  node: string,
  content: string,
  card = 'project',
  record = [
    'alignment',
    'integrated-acceptance',
    'debt-assessment',
    'component-review',
    'system-review',
  ].includes(node)
    ? 'review.md'
    : 'status.md',
): Step => ({
  node,
  card,
  tool: 'write',
  args: { path: `record:///${record}?card=${card}`, content },
});
export const decision = (
  node: string,
  outcome: string,
  content: string,
  card = 'project',
): Step[] => [author(node, content, card), verdict(node, outcome, card)];
// The disposable project's own commands, not a Saivage VC adapter. Only submit may
// write development.json. Its exclusive turn and expected base cover the actual write.
export function seedDeliveryWorkspace(root: string, holdVerification: boolean) {
  const directory = join(root, 'delivery');
  mkdirSync(directory);
  const base = { quota: 2, label: 'widget' };
  writeFileSync(join(directory, 'development.json'), JSON.stringify(base));
  writeFileSync(join(directory, 'parked.json'), JSON.stringify(base));
  writeFileSync(join(directory, 'writer-turn'), 'turn-current');
  if (holdVerification) writeFileSync(join(directory, 'verification-held'), '');
  writeFileSync(join(directory, 'project.cjs'), `
const { createHash } = require('node:crypto');
const { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } = require('node:fs');
const [op, ...args] = process.argv.slice(2);
const load = (name) => JSON.parse(readFileSync(name, 'utf8'));
const save = (name, value) => writeFileSync(name, JSON.stringify(value));
const id = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const reply = (value) => process.stdout.write(JSON.stringify(value));
const checkQuota = (value) => value.quota === 3;
const current = () => load('development.json');

switch (op) {
  case 'check-base': {
    const value = current();
    if (id(value) !== args[0]) throw Error('wrong check base');
    const passed = checkQuota(value);
    reply({ base: id(value), passed });
    process.exitCode = passed ? 0 : 1;
    break;
  }
  case 'prepare': {
    const [name, expectedBase, label] = args;
    const source = current();
    if (id(source) !== expectedBase) throw Error('wrong preparation base');
    const candidate = { ...source, quota: 3, label };
    const evidence = { base: expectedBase, identity: id(candidate), candidate, affectedCheck: checkQuota(candidate) };
    if (!evidence.affectedCheck) throw Error('affected check failed');
    save(name + '.json', evidence);
    reply(evidence);
    break;
  }
  case 'submit': {
    const [name, expectedBase, expectedCandidate, turn] = args;
    appendFileSync('submit-attempts', turn + '\\n');
    mkdirSync('writer-held');
    const release = () => rmdirSync('writer-held');
    const fail = (reason) => { release(); process.stderr.write(reason); process.exitCode = 1; };
    if (readFileSync('writer-turn', 'utf8') !== turn) { fail('writer turn is not current'); break; }
    if (id(current()) !== expectedBase) { fail('development base changed'); break; }
    const { candidate, base } = load(name + '.json');
    if (base !== expectedBase || id(candidate) !== expectedCandidate) { fail('reviewed input changed'); break; }
    save('next-development.json', candidate);
    renameSync('next-development.json', 'development.json');
    appendFileSync('writes', expectedCandidate + '\\n');
    const verify = () => {
      const value = current();
      if (id(value) !== expectedCandidate) { fail('destination verification failed'); return; }
      release();
      reply({ destination: 'development.json', base, identity: id(value), value });
    };
    if (existsSync('verification-held')) {
      const pending = setInterval(() => {
        if (existsSync('verification-held')) return;
        clearInterval(pending);
        verify();
      }, 20);
    } else verify();
    break;
  }
  case 'continue': {
    const value = current();
    if (id(value) !== args[0]) throw Error('prerequisite not incorporated');
    if (id(load('parked.json')) === id(value)) throw Error('fixture must distinguish parked input');
    const derived = { base: id(value), nextQuota: value.quota + 1 };
    save('dependent.json', derived);
    reply(derived);
    break;
  }
  default: throw Error('unknown fixture operation');
}
`);
  return { directory, base };
}
