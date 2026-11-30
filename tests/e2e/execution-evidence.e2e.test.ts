import { expect, it } from '@jest/globals';
import { TEST_SELECTED_CONFIG_PATH } from '../helpers/workspace-selected-config.js';
import { executionProductionFixture, executionReport } from '../helpers/execution-production-fixture.js';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { readProject } from '../../src/tools/project-file-tools.js';
import { cardAcceptedRecordFile } from '../../src/persistence/layout.js';
import { authoredRecordVersionArtifactSchema } from '../../src/persistence/canonical-record-artifacts.js';
import { parseOperatorResponse } from '../../src/contracts/operator-api.js';
import { readConversation } from '../../src/persistence/conversation-file.js';

it.each([0, 9])(
  'real server routes actual agent → shell → assessment/repair and postcommit hook, exit %i',
  async (exitCode) => {
    const fixture = await executionProductionFixture(exitCode);
    try {
      await fixture.run();
      const headers = { authorization: `Bearer ${fixture.token}` };
      const request = async (path: string) => fetch(`${fixture.origin}${path}`, { headers });
      const response = await request('/api/cards/project/executions');
      expect(response.status).toBe(200);
      const list = parseOperatorResponse('cards.executions.list', 200, await response.json());
      expect(list.rows.map((row) => row.kind)).toEqual([
        'invocation_started',
        'process_started',
        'invocation_finished',
        'invocation_started',
        'process_started',
        'invocation_finished',
      ]);
      expect(list.rows[0]!.binding).toMatchObject({ kind: 'node', node_id: 'check' });
      expect(list.rows[3]!.binding).toMatchObject({
        kind: 'card-hook',
        status: exitCode ? 'blocked' : 'done',
        committed_card_artifact: { entry_id: expect.any(String), version: expect.any(Number) },
      });
      for (const [index, marker] of [
        [0, 'ACTUAL-ACTION-OUTPUT'],
        [3, 'ACTUAL-HOOK-OUTPUT'],
      ] as const) {
        const invocation = list.rows[index]!.invocation_id;
        const result = await request(`/api/cards/project/executions/${invocation}`);
        expect(result.status).toBe(200);
        const detail = parseOperatorResponse('cards.executions.get', 200, await result.json());
        expect(JSON.stringify(detail)).not.toContain('synthetic-env-not-public');
        expect(detail).toMatchObject({
          operation: 'shell.run',
          completion: 'retained',
          disposition: 'returned',
          leader_exit: { exit_code: index === 0 ? exitCode : 0 },
          process: { group: 'absent', stdout: 'eof', stderr: 'eof' },
        });
        const stdout = detail.files.find((file) => file.label === 'stdout')!;
        expect(stdout.source).toBe('capture');
        const expected = index === 0 ? executionReport : 'ACTUAL-HOOK-OUTPUT\n';
        const preview = await request(
          `/api/cards/project/executions/${invocation}/files/${stdout.key}`,
        );
        expect(preview.status).toBe(200);
        const previewBody = parseOperatorResponse('cards.executions.file', 200, await preview.json());
        expect(previewBody).toEqual({ source: 'capture', content: expected });
        expect(previewBody.content).toContain(marker);
        const download = await request(
          `/api/cards/project/executions/${invocation}/files/${stdout.key}/download`,
        );
        expect(download.status).toBe(200);
        expect(download.headers.get('content-disposition')).toBe('attachment; filename="execution-output.txt"');
        expect(download.headers.get('content-type')).toBe('text/plain; charset=utf-8');
        expect(download.headers.get('cache-control')).toBe('no-store');
        // Fetch.text() strips a leading BOM; inspect the actual transmitted bytes instead.
        const downloaded = Buffer.from(await download.arrayBuffer());
        expect(downloaded).toEqual(Buffer.from(expected));
        if (index !== 0) continue;

        const base = `/api/cards/project/executions/${invocation}/files`;
        const current = detail.files.find((file) => file.label === 'action-report.txt')!;
        expect(current.source).toBe('current');
        const selected = `${base}/${current.key}`;
        const currentPreview = await request(selected);
        expect(currentPreview.status).toBe(200);
        expect(await currentPreview.json()).toEqual({ source: 'current', content: 'mutable action report' });
        const currentDownload = await request(`${selected}/download`);
        expect(currentDownload.status).toBe(200);
        expect(Buffer.from(await currentDownload.arrayBuffer())).toEqual(Buffer.from('mutable action report'));

        const expectRefusal = async (path: string, status: number) => {
          for (const suffix of ['', '/download']) {
            const denied = await request(`${path}${suffix}`);
            expect(denied.status).toBe(status);
            expect(denied.headers.get('content-disposition')).toBeNull();
            expect(await denied.text()).not.toContain('PROTECTED-FIXTURE-CONTENT');
          }
        };
        for (const suffix of ['', '/download']) {
          const unauthorized = await fetch(`${fixture.origin}${selected}${suffix}`);
          expect(unauthorized.status).toBe(401);
          expect(unauthorized.headers.get('content-disposition')).toBeNull();
        }
        await expectRefusal(`${base}/${list.rows[4]!.row_id}:0`, 404);
        const currentPath = join(fixture.root, 'action-report.txt');
        writeFileSync(currentPath, Buffer.alloc(1_048_577, 0x61));
        await expectRefusal(selected, 413);
        writeFileSync(currentPath, Buffer.from([0xff, 0x00]));
        await expectRefusal(selected, 415);
        unlinkSync(currentPath);
        const attic = join(fixture.root, '.saivage/repair-attic');
        mkdirSync(attic, { recursive: true });
        const protectedPath = join(attic, 'disposable-fixture.txt');
        writeFileSync(protectedPath, 'PROTECTED-FIXTURE-CONTENT');
        symlinkSync(protectedPath, currentPath);
        await expectRefusal(selected, 403);
      }
      expect(fixture.counts().workflowCalls).toBe(2);
      const conversation = readConversation(fixture.root, 'agent:planner:project').physicalRows;
      expect(conversation.some((row) => row.tool === 'emit_result')).toBe(true);
      expect(
        conversation
          .filter((row) => row.kind === 'activity')
          .map((row) => row.content)
          .join('\n'),
      ).toContain(exitCode ? 'repair' : 'assess');
      expect((await request('/api/cards/project/agent-sessions')).status).toBe(200);
    } finally {
      await fixture.close();
    }
  },
  60_000,
);

it.each([['passed', 0, false], ['failed', 9, false], ['timed_out', 0, true]] as const)(
  'publishes real complete stdout as an independent ordinary record: %s', async (outcome, code, deadline) => {
    const fixture = await executionProductionFixture(code, deadline);
    try {
      await fixture.run();
      const headers = { authorization: `Bearer ${fixture.token}` };
      const get = async (path: string) => {
        const response = await fetch(`${fixture.origin}${path}`, { headers });
        expect(response.status).toBe(200);
        return response.json() as Promise<any>;
      };
      const prefix = '/api/cards/project/records/check-report.md';
      const first = fixture.cards.readRecordCurrent('project', 'check-report.md');
      if (first.kind !== 'found') throw new Error('Expected report');
      const accepted = first.value.projection!.accepted!;
      expect(accepted).toMatchObject({ source_version: 1, content: executionReport,
        size_bytes: Buffer.byteLength(executionReport), content_sha256: createHash('sha256').update(executionReport).digest('hex'),
        author: { kind: 'action-output', operation: 'shell.run', node_id: 'check', outcome,
          output: { source: 'command-stdout', size_bytes: Buffer.byteLength(executionReport), sha256: createHash('sha256').update(executionReport).digest('hex') } } });
      expect(accepted.content).not.toContain('DISTINCT-STDERR-ONLY');
      const firstArtifact = authoredRecordVersionArtifactSchema.parse(JSON.parse(readFileSync(cardAcceptedRecordFile(fixture.root, 'project', accepted.source_entry_id), 'utf8')));
      expect(firstArtifact.predecessor).toBeNull();
      if (accepted.author.kind !== 'action-output' || accepted.author.process_id === null) throw new Error('Expected actual shell output process');
      const capture = join(fixture.root, '.saivage/work/cards/project/processes', accepted.author.process_id, 'stdout.log');
      expect(readFileSync(capture)).toEqual(Buffer.from(executionReport));
      const current = await get(prefix);
      expect(current.record.accepted.author).toEqual(accepted.author);
      expect(current.record.accepted.content).toBe(executionReport);
      const file = await get(`/api/files/content?path=${encodeURIComponent('.saivage/cards/project/check-report.md')}`);
      expect(file.content).toBe(executionReport);
      const history = await get(`${prefix}/versions/1`);
      const diff = await get(`${prefix}/diff?from=1&to=current`);
      const context = { authority: testWorkspaceAuthority('project'), projectRoot: fixture.root, selectedConfigPath: TEST_SELECTED_CONFIG_PATH, store: fixture.cards, agentName: 'planner', cardId: 'project' };
      for (const path of ['record:///check-report.md?card=project', 'record:///check-report.md?card=project&v=1']) {
        expect((await readProject(context, { path })).data).toMatchObject({ content_author: accepted.author });
      }
      writeFileSync(capture, 'Changed disposable capture only');
      expect(await get(`${prefix}/versions/1`)).toEqual(history);
      unlinkSync(capture);
      expect(await get(prefix)).toEqual(current);
      expect(await get(`${prefix}/diff?from=1&to=current`)).toEqual(diff);
      if (!deadline) {
        fixture.cards.setStatus('project', 'changed');
        await fixture.run();
        const second = fixture.cards.readRecordCurrent('project', 'check-report.md');
        if (second.kind !== 'found') throw new Error('Expected second report');
        expect(second.value.projection!.accepted).toMatchObject({ content: executionReport, source_version: 2,
          content_sha256: accepted.content_sha256, size_bytes: accepted.size_bytes });
        expect(second.value.projection!.headId).not.toBe(first.value.projection!.headId);
        expect(second.value.projection!.accepted!.source_entry_id).not.toBe(accepted.source_entry_id);
        expect(second.value.projection!.accepted!.author).not.toEqual(accepted.author);
        const secondArtifact = authoredRecordVersionArtifactSchema.parse(JSON.parse(readFileSync(cardAcceptedRecordFile(fixture.root, 'project', second.value.projection!.accepted!.source_entry_id), 'utf8')));
        expect(secondArtifact.predecessor).toMatchObject({ entry_id: accepted.source_entry_id, version: 1 });
        expect((await readProject(context, { path: 'record:///check-report.md?card=project' })).data).toMatchObject({ content_author: second.value.projection!.accepted!.author, accepted_version_url: 'record:///check-report.md?card=project&v=2', revision: second.value.projection!.revision });
        expect((await readProject(context, { path: 'record:///check-report.md?card=project&v=2' })).data).toMatchObject({ content_author: second.value.projection!.accepted!.author, version: 2, revision: null, head_id: null });
        expect(await get(`${prefix}/diff?from=1&to=2`)).toMatchObject({ hunks: [] });
        expect(await get(`${prefix}/history`)).toMatchObject({ total: 2, versions: [{ version: 1 }, { version: 2 }] });
        expect(await get(`${prefix}/versions/1`)).toEqual(history);
        expect((await readProject(context, { path: 'record:///check-report.md?card=project&v=1' })).data).toMatchObject({ content_author: accepted.author });
      }
      fixture.cards.openRecord('project', 'check-report.md');
      expect((await readProject(context, { path: 'record:///check-report.md?card=project', metadata_only: true })).data).toMatchObject({ content_author: null });
      expect(readConversation(fixture.root, 'agent:planner:project').physicalRows.filter(row => row.kind === 'tool_result').every(row => row.tool === 'emit_result')).toBe(true);
    } finally { await fixture.close(); }
  }, 60_000,
);
import { testWorkspaceAuthority } from '../helpers/capability-grants.js';
