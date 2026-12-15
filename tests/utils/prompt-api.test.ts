import { describe, expect, it } from '@jest/globals';
import { compilePromptTemplate, renderCompiledPrompt } from '../../src/utils/prompt-api.js';

const templateName='test-template';
const compile=(text:string,kind:'global-agent'|'workflow-agent'|'process'|'record-context'|'record-initializer'='workflow-agent',fragments:Record<string,string>={})=>compilePromptTemplate({host:kind==='global-agent'?{kind}:{kind,cardType:'code'},name:templateName,path:'host.md',text,resolveFragment:(id)=>{if(!(id in fragments))throw Object.assign(new Error(`missing ${id}`),{code:'ENOENT'});return{path:`fragments/${id}.md`,text:fragments[id]!};}});

describe('prompt template compiler',()=>{
  it('resolves frozen, adjacent token intervals on final UTF-16 values, never on inserted syntax', () => {
    const host = { kind: 'global-agent' } as const;
    const body = '\n{{>a}}{{>a}}!';
    const value = '😀{{show_once}}';
    const render = (text: string, a: string, vocabularySnippet = value) =>
      renderCompiledPrompt(host, templateName, compile(text, host.kind, { a }), { vocabularySnippet });
    const slot = '{{vocabularySnippet}}';
    const marked = `{{show_once}}${slot}`;
    const compiled = compile(body, host.kind, { a: marked });
    expect(compiled.tokens.filter(t => t.kind === 'placeholder')).toHaveLength(2);
    expect(Object.isFrozen(compiled.markedTokens)).toBe(true);
    expect(compiled.markedTokens!.every(Object.isFrozen)).toBe(true);
    const text = `\n${value}${value}!`;
    expect(render(body, slot)).toStrictEqual({ text });
    expect(render(`{{show_once}}${body}`, slot)).toEqual({ text, show_once: [{ start: 0, end: text.length }] });
    expect(render(body, marked)).toEqual({ text, show_once: [
      { start: 1, end: 1 + value.length }, { start: 1 + value.length, end: 1 + 2 * value.length },
    ] });
    expect(() => render(body, marked, '')).toThrow(/show_once/);
    expect(() => render('{{>a}}\uDE00', marked, '\uD83D')).toThrow(/show_once/);
  });

  it('requires a single initial directive and keeps contract, record slots and initializers indivisible', () => {
    const mark = '{{show_once}}';
    for (const text of [` ${mark}x`, `${mark}${mark}x`, `${mark}\n`, `x${mark}`])
      expect(() => compile(text, 'process')).toThrow();
    for (const a of [mark, `x${mark}`, `${mark}${mark}x`])
      expect(() => compile('{{>a}}', 'process', { a })).toThrow();
    expect(() => compile(`${mark}{{>a}}`, 'process', { a: `${mark}x` })).toThrow(/overlapping/);
    expect(() => compile(`${mark}x`, 'record-initializer')).toThrow(/show_once/);
    expect(() => compile('{{>a}}', 'record-initializer', { a: `${mark}x` })).toThrow(/show_once/);
    expect(() => compile('{{>a}}', 'workflow-agent', { a: `${mark}{{contractDescription}}` })).toThrow(/protected/);
    for (const slot of ['recordSelection', 'recordContent', 'recordDataOrWrite'])
      expect(() => compile('{{recordSelection}}{{>a}}', 'record-context', { a: `${mark}{{${slot}}}` })).toThrow(/protected/);
    expect(() => compile(`${mark}{{contractDescription}}`)).not.toThrow();
    expect(() => compile(`${mark}{{recordSelection}}{{recordContent}}`, 'record-context')).not.toThrow();
  });
  it('counts value and field slots together after fragment expansion, only for record context', () => {
    const record = (slot: string) => compilePromptTemplate({
      host: { kind: 'record-context', cardType: 'project' }, name: templateName, path: 'host.md',
      text: `{{recordSelection}} {{> data}} ${slot}`,
      resolveFragment: () => ({ path: 'data.md', text: '{{recordDataOrWrite}}' }),
    });
    expect(() => record('')).not.toThrow();
    for (const slot of ['{{recordDataOrWrite}}', '{{recordContent}}'])
      expect(() => record(slot)).toThrow(/found 2/);
    expect(() => compile('{{recordDataOrWrite}}', 'process')).toThrow(/inapplicable/);
  });
  it.each(['direct', 'fragment'] as const)('preserves literal negative result guidance from a %s host input', (input) => {
    const guidance = 'When reporting a node result, do not claim done, blocked, or failed from an earlier workflow.';
    const compiled = input === 'direct'
      ? compile(`${guidance}\n{{contractDescription}}`)
      : compile('{{> guidance}}\n{{contractDescription}}', 'workflow-agent', { guidance });
    expect(renderCompiledPrompt({kind:'workflow-agent',cardType:'code'}, templateName, compiled, {contractDescription:'Generated node contract'}).text)
      .toBe(`${guidance}\nGenerated node contract`);
  });
  it('renders direct repeated fragments in semantic order and counts the expanded contract',()=>{
    const compiled=compile('A {{> contract}} B {{> detail}} C {{> detail}}','workflow-agent',{contract:'{{contractDescription}}',detail:'detail'});
    expect(renderCompiledPrompt({kind:'workflow-agent',cardType:'code'},templateName,compiled,{contractDescription:'contract'}).text).toBe('A contract B detail C detail');
    expect(Object.isFrozen(compiled.tokens)).toBe(true);
  });
  it('rejects malformed, nested, missing, and host-inapplicable syntax',()=>{
    expect(()=>compile('Use }}')).toThrow(/stray/);
    expect(()=>compile('{{outer {{inner}}')).toThrow(/nested/);
    expect(()=>compile('{{> missing}} {{contractDescription}}')).toThrow(/missing/);
    expect(()=>compile('{{> outer}} {{contractDescription}}','workflow-agent',{outer:'{{> inner}}'})).toThrow(/contains a fragment include/);
    expect(()=>compile('{{contractDescription}}','process')).toThrow(/inapplicable/);
    expect(()=>compile('{{cardType}}','global-agent')).toThrow(/inapplicable/);
  });
  it('rejects removed dynamic placeholders from every former host',()=>{
    for(const token of ['projectContext','toolList'])expect(()=>compile(`{{${token}}}`,'global-agent')).toThrow(/inapplicable/);
    for(const token of ['cardId','cardTitle','cardBrief','cardType','toolList'])expect(()=>compile(`{{contractDescription}} {{${token}}}`,'workflow-agent')).toThrow(/inapplicable/);
  });
  it('requires exactly one workflow contract after expansion',()=>{
    expect(()=>compile('none')).toThrow(/found 0/);
    expect(()=>compile('{{> contract}} {{contractDescription}}','workflow-agent',{contract:'{{contractDescription}}'})).toThrow(/found 2/);
  });
});
