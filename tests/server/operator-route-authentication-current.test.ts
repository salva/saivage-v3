import { describe,expect,it,jest } from '@jest/globals';
import Fastify from 'fastify';
import type { Environment } from '../../src/config/index.js';
import { operatorApiContracts,type OperatorApiOperationId,type OperatorRouteContract } from '../../src/contracts/operator-api.js';
import { AuthPolicy } from '../../src/server/auth-policy.js';
import { createFastifyApp } from '../../src/server/composition/fastify-app.js';
import { ContractRuntime, type ContractRequestContext } from '../../src/server/contract-runtime.js';
import { testApplicationFatalPort } from '../helpers/test-application-fatal-port.js';
import { createEventLog } from '../../src/observability/index.js';

const cases=[
  {operationId:'mcp.start',url:'/api/mcp/servers/browser/start',body:{serverName:'browser',status:'running',toolCount:1}},
  {operationId:'mcp.stop',url:'/api/mcp/servers/browser/stop',body:{serverName:'browser',status:'stopped',toolCount:0}},
  {operationId:'mcp.restart',url:'/api/mcp/servers/browser/restart',body:{serverName:'browser',status:'running',toolCount:0}},
  {operationId:'agents.currentInstructions',url:'/api/agents/agent%3Aanalyst%3Aglobal/current-instructions',body:{session_id:'agent:analyst:global',basis:'server_loaded_configuration',scope:{kind:'global'},bindings:[{kind:'global',instructions:'Safe current instructions'}]}},
  {operationId:'agents.detail',url:'/api/agents/agent%3Aanalyst%3Aglobal',body:{session:{id:'agent:analyst:global',agent_name:'analyst',session_scope:'global',card_id:null,started_at:'2026-07-24T00:00:00.000Z',status:'active',activity:'busy',compaction:null},provider_wait:{purpose:'primary',reason:'overload',reevaluate_at:'2026-07-24T00:00:30.000Z',outage:{attempts:1,elapsed_ms:0,last_failure:'server_overloaded',eligible_at:'2026-07-24T00:00:30.000Z'}}}},
  {operationId:'events.list',url:'/api/events',body:{events:[],total:0}},
  {operationId:'processes.list',url:'/api/processes',body:{processes:[]}},
  {operationId:'controlActions.list',url:'/api/control-actions',body:{control_actions:[],total:0}},
] as const satisfies ReadonlyArray<{operationId:OperatorApiOperationId;url:string;body:unknown}>;
function mount(authPolicy:AuthPolicy){const fastify=Fastify({logger:false});const contracts:Record<string,OperatorRouteContract>={};const handlers:Record<string,()=>{body:unknown}>={};for(const value of cases){contracts[value.operationId]=operatorApiContracts[value.operationId];handlers[value.operationId]=jest.fn(()=>({body:value.body}));}contracts['health.liveness']=operatorApiContracts['health.liveness'];handlers['health.liveness']=jest.fn(()=>({body:{status:'ok',version:'test',project:'test'}}));new ContractRuntime({authPolicy,eventLogger:createEventLog('.'),fatalPort:testApplicationFatalPort}).mount(fastify,contracts,handlers);return{fastify,handlers};}

describe('current operator route authentication',()=>{
  it('authenticates protected routes before request validation or handler entry',async()=>{const{fastify,handlers}=mount(new AuthPolicy({apiToken:'route-token'}));try{for(const value of cases){const method=operatorApiContracts[value.operationId].method;const payload=method==='POST'?{}:undefined;const missing=await fastify.inject({method,url:value.url,payload});expect(missing.statusCode).toBe(401);expect(handlers[value.operationId]).not.toHaveBeenCalled();const wrong=await fastify.inject({method,url:value.url,payload,headers:{authorization:'Bearer wrong'}});expect(wrong.statusCode).toBe(401);const admitted=await fastify.inject({method,url:value.url,payload,headers:{authorization:'Bearer route-token'}});expect(admitted.statusCode).toBe(200);expect(admitted.json()).toEqual(value.body);}const malformed=await fastify.inject({method:'GET',url:'/api/events?limit=-1'});expect(malformed.statusCode).toBe(401);}finally{await fastify.close();}});
  it('keeps health public and admits protected routes without headers only when auth is disabled',async()=>{const secured=mount(new AuthPolicy({apiToken:'route-token'}));try{expect((await secured.fastify.inject({method:'GET',url:'/health'})).statusCode).toBe(200);}finally{await secured.fastify.close();}const open=mount(new AuthPolicy());try{for(const value of cases){const method=operatorApiContracts[value.operationId].method;expect((await open.fastify.inject({method,url:value.url,payload:method==='POST'?{}:undefined})).statusCode).toBe(200);}}finally{await open.fastify.close();}});
});

const startCase = cases[0];
const authHeaders = { authorization: 'Bearer route-token' };
const jsonHeaders = { 'content-type': 'application/json' };
const startRequest = { method: 'POST', url: startCase.url } as const;
const incompleteJson = '{';
const executionsContract = operatorApiContracts['cards.executions.list'];

function jsonDecodeFailure() {
  try {
    JSON.parse(incompleteJson);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return { statusCode: 400, error: 'Bad Request', message: error.message };
  }
  throw new Error('The incomplete JSON fixture must fail native decoding.');
}

async function mountComposed(authPolicy: AuthPolicy) {
  const fastify = await createFastifyApp(
    { nodeEnv: 'test', server: { logLevel: 'silent' } } as Environment,
    testApplicationFatalPort,
  );
  const validate = jest.spyOn(authPolicy, 'validateHttpRequest');
  const preParsing = jest.fn();
  fastify.addHook('preParsing', (_request, _reply, _payload, done) => {
    preParsing();
    done();
  });
  const start = jest.fn(() => ({ body: startCase.body }));
  const health = jest.fn(() => ({ body: { status: 'ok', version: 'test', project: 'test' } }));
  const executions = jest.fn((_context: ContractRequestContext<typeof executionsContract>) => ({
    body: { rows: [], next_cursor: null },
  }));
  const unexpectedEvidence = (): never => { throw new Error('Unexpected response mismatch in admission fixture.'); };
  new ContractRuntime({
    authPolicy,
    eventLogger: { appendEvent: unexpectedEvidence, appendEventPrepared: unexpectedEvidence },
    fatalPort: testApplicationFatalPort,
  }).mount(fastify, {
    start: operatorApiContracts['mcp.start'],
    health: operatorApiContracts['health.liveness'],
    executions: executionsContract,
  }, { start, health, executions });
  return { fastify, validate, preParsing, start, health, executions };
}

describe('operator admission in the composed Fastify app', () => {
  it.each([
    ['missing', jsonHeaders],
    ['wrong', { ...jsonHeaders, authorization: 'Bearer wrong' }],
  ] as const)('denies a %s bearer header before preParsing or operation work', async (_kind, headers) => {
    const { fastify, validate, preParsing, start } = await mountComposed(new AuthPolicy({ apiToken: 'route-token' }));
    try {
      const response = await fastify.inject({ ...startRequest, headers, payload: incompleteJson });

      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual({ error: 'Unauthorized', statusCode: 401 });
      expect(validate).toHaveBeenCalledTimes(1);
      expect(preParsing).not.toHaveBeenCalled();
      expect(start).not.toHaveBeenCalled();
    } finally {
      await fastify.close();
    }
  });

  it('preserves native JSON diagnostics for admitted and unmatched requests', async () => {
    const { fastify, validate, preParsing, start } = await mountComposed(new AuthPolicy({ apiToken: 'route-token' }));
    try {
      const expected = jsonDecodeFailure();
      const admitted = await fastify.inject({
        ...startRequest, headers: { ...jsonHeaders, ...authHeaders }, payload: incompleteJson,
      });
      expect(admitted.statusCode).toBe(400);
      expect(admitted.json()).toEqual(expected);
      expect(validate).toHaveBeenCalledTimes(1);
      expect(preParsing).toHaveBeenCalledTimes(1);
      expect(start).not.toHaveBeenCalled();

      validate.mockClear();
      const unmatched = await fastify.inject({
        ...startRequest, url: '/api/unregistered', headers: jsonHeaders, payload: incompleteJson,
      });
      expect(unmatched.statusCode).toBe(400);
      expect(unmatched.json()).toEqual(expected);
      expect(validate).not.toHaveBeenCalled();
      expect(start).not.toHaveBeenCalled();
    } finally {
      await fastify.close();
    }
  });

  it.each([true, false])('parses and invokes once with bearer authentication enabled=%s', async (enabled) => {
    const { fastify, validate, preParsing, start } = await mountComposed(
      new AuthPolicy(enabled ? { apiToken: 'route-token' } : {}),
    );
    try {
      const response = await fastify.inject({
        ...startRequest, headers: enabled ? { ...jsonHeaders, ...authHeaders } : jsonHeaders, payload: '{}',
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual(startCase.body);
      expect(validate).toHaveBeenCalledTimes(1);
      expect(preParsing).toHaveBeenCalledTimes(1);
      expect(start).toHaveBeenCalledTimes(1);
    } finally {
      await fastify.close();
    }
  });

  it('keeps decoded body schema failures as declared 400 issue data', async () => {
    const { fastify, validate, preParsing, start } = await mountComposed(new AuthPolicy({ apiToken: 'route-token' }));
    try {
      const response = await fastify.inject({
        ...startRequest, headers: { ...jsonHeaders, ...authHeaders }, payload: '{"extra":true}',
      });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({
        error: 'ValidationError',
        message: 'mcp.start body did not match the operator API contract',
        issues: [{ path: '', message: "Unrecognized key(s) in object: 'extra'" }],
      });
      expect(validate).toHaveBeenCalledTimes(1);
      expect(preParsing).toHaveBeenCalledTimes(1);
      expect(start).not.toHaveBeenCalled();
    } finally {
      await fastify.close();
    }
  });

  it('passes transformed query values and defaults to the admitted operation', async () => {
    const { fastify, validate, executions } = await mountComposed(new AuthPolicy({ apiToken: 'route-token' }));
    try {
      for (const [suffix, limit] of [['', 50], ['?limit=7', 7]] as const) {
        validate.mockClear();
        executions.mockClear();
        const response = await fastify.inject({
          method: 'GET', url: `/api/cards/card-a/executions${suffix}`, headers: authHeaders,
        });
        expect(response.statusCode).toBe(200);
        expect(validate).toHaveBeenCalledTimes(1);
        expect(executions).toHaveBeenCalledTimes(1);
        expect(executions.mock.calls[0]?.[0].query).toEqual({ limit });
      }
    } finally {
      await fastify.close();
    }
  });

  it('leaves public health and CORS preflight outside operator admission', async () => {
    const { fastify, validate, health, start, executions } = await mountComposed(new AuthPolicy({ apiToken: 'route-token' }));
    try {
      const live = await fastify.inject({ method: 'GET', url: '/health' });
      expect(live.statusCode).toBe(200);
      expect(health).toHaveBeenCalledTimes(1);

      const preflight = await fastify.inject({
        ...startRequest, method: 'OPTIONS',
        headers: { origin: 'https://operator.example', 'access-control-request-method': 'POST' },
      });
      expect(preflight.statusCode).toBe(204);
      expect(preflight.headers['access-control-allow-origin']).toBe('*');
      expect(validate).not.toHaveBeenCalled();
      expect(start).not.toHaveBeenCalled();
      expect(executions).not.toHaveBeenCalled();
    } finally {
      await fastify.close();
    }
  });
});
