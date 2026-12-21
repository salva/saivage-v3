import { expect, it, jest } from '@jest/globals';
import Fastify, { type FastifyInstance } from 'fastify';
import type { ExternalAnalystOperations } from '../../src/application/index.js';

// Inject default and nondefault authorities without binding a socket.
const servers:FastifyInstance[]=[];
const fastify = jest.fn(() => {
  const server=Fastify({logger:false});
  servers.push(server);
  return server;
});
jest.unstable_mockModule('fastify', () => ({default:fastify}));
const { createAnalystMcpServer } = await import('../../src/server/analyst-mcp-server.js');

it.each([
  {host:'127.0.0.1',port:80,authority:'127.0.0.1',rejected:['127.0.0.1:80','localhost']},
  {host:'::1',port:80,authority:'[::1]',rejected:['[::1]:80','localhost']},
  {host:'::1',port:18090,authority:'[::1]:18090',rejected:['[0:0:0:0:0:0:0:1]:18090','[::1]']},
])('derives the endpoint and exact request authority for $host on port $port', async ({host,port,authority,rejected}) => {
  const listener = createAnalystMcpServer({
    startup:{mode:'external',host,port,principal:'test-client',token:'synthetic-token',tools:[]},
    binding:{project_identity_digest:'digest',project_name:'Synthetic project',analyst_policy:'analyst',principal:'test-client'},
    // GET admission terminates before consuming operations or context.
    operations:{} as ExternalAnalystOperations,
    context:()=>{throw new Error('Unexpected context consumption');},
    fatalPort:{publicationOutcomeUnknown(error):never {throw error;}},
    onOwnerFailure(error){throw error;},
  });
  const http=servers.at(-1)!;
  try {
    expect(listener.endpoint).toBe(`http://${authority}/mcp/analyst/digest`);
    for(const requestHost of [authority,...rejected]) {
      const response=await http.inject({method:'GET',url:'/mcp/analyst/digest',headers:{host:requestHost,authorization:'Bearer synthetic-token'}});
      expect(response.statusCode).toBe(requestHost===authority?405:403);
    }
  } finally {await listener.cleanupForApplicationStop();}
});
