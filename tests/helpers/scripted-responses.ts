export function scriptedResponses(output: string | { id: string; name: string; args: object }, usage?: object): Response {
  const item = typeof output === 'string'
    ? { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: output }] }
    : { type: 'function_call', call_id: output.id, name: output.name, arguments: JSON.stringify(output.args) };
  return Response.json({ status: 'completed', output: [item], usage });
}
