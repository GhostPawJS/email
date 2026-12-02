import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Mailbox } from '../mailbox.ts';
import { commandFixture } from '../test/command_fixture.ts';
import { withMailbox } from './lifecycle.ts';

test('withMailbox removes its signal handlers and releases the mailbox when connect fails', async (t) => {
	const { disconnect } = commandFixture(t);
	t.mock.method(Mailbox.prototype, 'connect', async () => {
		throw new Error('connect refused');
	});
	const before = [process.listenerCount('SIGINT'), process.listenerCount('SIGTERM')];
	const account = {
		name: 'test',
		imap: { host: 'fake', port: 993, tls: true },
		smtp: { host: 'fake', port: 587, tls: false },
		auth: { type: 'password' as const, user: 'reader', pass: 'pw' },
	};
	await assert.rejects(
		withMailbox(account, async () => 'unreachable'),
		/connect refused/,
	);
	assert.deepEqual([process.listenerCount('SIGINT'), process.listenerCount('SIGTERM')], before);
	assert.equal(disconnect.mock.callCount(), 1);
});
