import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import Fastify from 'fastify';
import type { RuntimeApplication } from '../../src/application/runtime-composition.js';

const [root, mode] = process.argv.slice(2);
if (!root || !['unlink', 'fsync', 'close', 'notice'].includes(mode!)) throw new Error('Expected synthetic root and fault mode');
const marker = fs.openSync(join(root, 'marker'), 'a');
const mark = (text: string) => fs.writeSync(marker, `${text}\n`);
// Install before the replacement owner captures the real syscall table.
const rename = fs.renameSync;
fs.renameSync = (from, to) => {
  if (to === join(root, '.saivage/agents/project-notices.jsonl')) {
    mark('notice');
    throw new Error('synthetic private rename fault');
  }
  rename(from, to);
};
syncBuiltinESMExports();
const { CardService, initProjectTree, TEST_WORKFLOWS } = await import('../helpers/canonical-project.js');
const { compactWorkGcCard } = await import('../helpers/work-gc-compaction.js');
const { inventoryWorkGarbage, collectWorkGarbage } = await import('../../src/workspace/work-garbage-collector.js');
const { createApplicationFatalPort } = await import('../../src/contracts/publication-outcome.js');
const { ContractRuntime } = await import('../../src/server/contract-runtime.js');
const { AuthPolicy } = await import('../../src/server/auth-policy.js');
const { createEventLog } = await import('../../src/observability/index.js');
const { workGcOperatorApiContracts } = await import('../../src/contracts/operator-api-work-gc.js');
const { buildWorkGcOperatorContractHandlers } = await import('../../src/server/routes/operator-work-gc-handlers.js');
initProjectTree(root);
compactWorkGcCard(root, TEST_WORKFLOWS);
new CardService(root).setStatus('project', 'cancelled');
const candidate = join(root, '.saivage/work/cards/project/tmp/disposable');
fs.mkdirSync(dirname(candidate), { recursive: true }); fs.writeFileSync(candidate, 'scratch');
fs.utimesSync(candidate, 1, 1);
const prior = join(dirname(candidate), 'confirmed');
fs.writeFileSync(prior, 'first'); fs.utimesSync(prior, 1, 1);
const fatal = createApplicationFatalPort();
const server = Fastify({ logger: false });
server.addHook('onSend', async () => { mark('headers'); });
server.addHook('onError', async () => { mark('http-error'); });
const unlink = fs.unlinkSync, fsync = fs.fsyncSync, close = fs.closeSync;
let deleting: 'prior' | 'candidate' | undefined;
fs.unlinkSync = path => {
  if (path === prior) deleting = 'prior';
  if (path === candidate) {
    mark('unlink'); deleting = 'candidate';
    if (mode === 'unlink') throw new Error('GC unlink uncertain');
  }
  return unlink(path);
};
fs.fsyncSync = fd => {
  if (deleting === 'candidate') {
    mark('fsync');
    if (mode === 'fsync') throw new Error('GC directory fsync uncertain');
  }
  return fsync(fd);
};
fs.closeSync = fd => {
  const stage = deleting;
  deleting = undefined;
  if (stage === 'candidate') {
    mark('descriptor-close');
    if (mode === 'close') throw new Error('GC directory close uncertain');
  }
  close(fd);
  if (stage === 'prior') mark('confirmed');
};
syncBuiltinESMExports();
const application = {
  getWorkGcStatus() { throw new Error('Unexpected status request'); },
  async collectWorkGarbage(_request: unknown, signal: AbortSignal) {
    const inventory = await inventoryWorkGarbage(root, signal);
    try {
      await collectWorkGarbage(inventory, { mode: 'delete' }, {
        workflows: TEST_WORKFLOWS, operationalInputs: {},
        protection: { retainAll: false, capturePaths: [] }, assertCollecting() {},
        fatal: error => fatal.publicationOutcomeUnknown(error),
      });
      mark('report');
    } finally { mark('admission-release'); }
    throw new Error('Fatal returned');
  },
} satisfies Pick<RuntimeApplication, 'getWorkGcStatus' | 'collectWorkGarbage'>;
new ContractRuntime({ authPolicy: new AuthPolicy({}),
  eventLogger: createEventLog(root), fatalPort: fatal }).mount(server,
  workGcOperatorApiContracts, buildWorkGcOperatorContractHandlers(application, false));
const origin = await server.listen({ host: '127.0.0.1', port: 0 });
mark('request');
const response = await fetch(`${origin}/api/runtime/gc-work`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'delete' }) });
// Headers are deliberately early; only terminal-plus-EOF could certify a result.
await response.text();
mark('client-response');
await server.close();
