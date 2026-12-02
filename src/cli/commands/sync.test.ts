import assert from 'node:assert/strict';
import { test } from 'node:test';
import { commandFixture } from '../../test/command_fixture.ts';
import { syncCommand } from './sync.ts';

test('sync defaults to syncing and passes parsed folder and body selections', async (t) => {
	const { run, ctx } = commandFixture(t);
	const sync = t.mock.method(ctx.network, 'sync');
	const r = await run(syncCommand, '--folders', 'INBOX, Sent', '--bodies', 'all', '--json');
	const data = JSON.parse(r.stdout);
	assert.equal(data.outcome, 'success');
	assert.match(data.summary, /3 new, 0 expunged/);
	assert.deepEqual(sync.mock.calls[0]?.arguments, [{ folders: ['INBOX', 'Sent'], bodies: 'all' }]);
	for (const [action, summary] of [
		['connect', 'Connected'],
		['disconnect', 'Disconnected'],
		['reconnect', 'Reconnected'],
		['refresh-folders', 'Refreshed folder list'],
		['watch', 'before watch'],
	] as const) {
		const r = await run(syncCommand, action, '--folders', 'INBOX');
		assert.ok(r.stdout.includes(summary), r.stdout);
	}
	for (const args of [['other'], ['sync', '--bodies', 'bad']]) {
		const r = await run(syncCommand, ...args);
		assert.equal(r.code, 1);
		assert.match(r.stderr, /Unknown action|--bodies must/);
	}
});
