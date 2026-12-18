import Fastify from 'fastify';

export function chatCall(id: string, name: string, args: unknown = '{}') {
  return { id, type: 'function', function: { name, arguments: args } };
}

export function chatChoice(finish_reason: unknown, tool_calls: unknown) {
  return {
    choices: [{ finish_reason, message: { role: 'assistant', content: 'fixture', tool_calls } }],
    usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 },
  };
}

export async function chatTurnHttp(...replies: unknown[]) {
  const server = Fastify({ logger: false });
  const requests: Array<{
    tools: Array<{ function: { name: string; description: string } }>;
    parallel_tool_calls: boolean;
    messages: Array<{ role: string; tool_calls?: Array<{ id: string }>; tool_call_id?: string }>;
  }> = [];
  server.post('/v1/chat/completions', (request, reply) => {
    const response = replies[requests.length];
    requests.push(request.body as (typeof requests)[number]);
    if (!response) return reply.code(400).send({});
    if (response instanceof Response)
      return response.text().then(text => reply.code(response.status).type('application/json').send(text));
    return reply.send(response);
  });
  const url = await server.listen({ host: '127.0.0.1', port: 0 });
  return { url, requests, close: () => server.close() };
}
