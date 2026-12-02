import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commandFixture } from '../../test/command_fixture.ts';
import { searchCommand } from './search.ts';

test('search passes filters and renders local and remote result identifiers', async (t) => {
	const { run, ctx } = commandFixture(t);
	const local = t.mock.method(ctx.read, 'search');
	const remote = t.mock.method(ctx.network, 'searchRemote');
	const r = await run(
		searchCommand,
		'agenda',
		'--folder',
		'Sent',
		'--limit',
		'3',
		'--has-attachments',
		'--unread-only',
		'--json',
	);
	const data = JSON.parse(r.stdout);
	assert.equal(data.outcome, 'success');
	assert.equal(data.entities[0].id, '42');
	assert.deepEqual(local.mock.calls[0]?.arguments, [
		'agenda',
		{ folder: 'Sent', limit: 3, hasAttachments: true, unreadOnly: true },
	]);
	const dates = ['--since', '2026-01-01', '--before', '2026-02-01'] as const;
	assert.match((await run(searchCommand, 'agenda', '--mode', 'remote', ...dates)).stdout, /uid:43/);
	assert.deepEqual(remote.mock.calls[0]?.arguments, [
		'INBOX',
		{ text: 'agenda', since: new Date(dates[1]), before: new Date(dates[3]) },
	]);
	for (const args of [
		['--limit', '0'],
		['--limit', '10abc'],
		['--mode', 'bad'],
	] as const) {
		const r = await run(searchCommand, 'agenda', ...args);
		assert.equal(r.code, 1);
		assert.ok(r.stderr.includes(args[0]));
	}
});
