import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { test } from 'node:test';
import { ImapSession } from '../imap/session.ts';
import { createEmailMcpServer } from '../mcp.ts';
import {
	insertMessage,
	listAccounts,
	listFolders,
	upsertAccount,
	upsertFolder,
} from '../store/index.ts';
import { defaultFolder } from '../test/tool_context.ts';
import { emailTools } from '../tools/aligned.ts';
import { emailMcpOptions } from './email_mcp_options.ts';
import { emailSurfaceTools } from './email_surface_tools.ts';
import { openEmailDb } from './open_email_db.ts';
import { serveEmailMcp } from './serve_email_mcp.ts';

test('discovery and tool listing never open a database or require an account', async () => {
	const server = createEmailMcpServer({ dbPath: '/unwritable/discovery/email.db' });
	const initialized = JSON.parse(
		(await server.handleLine(
			JSON.stringify({
				jsonrpc: '2.0',
				id: 1,
				method: 'initialize',
				params: {
					protocolVersion: '2025-11-25',
					capabilities: {},
					clientInfo: { name: 'test', version: '1' },
				},
			}),
		)) ?? 'null',
	);
	assert.equal(initialized.result.serverInfo.name, 'ghostpaw-email');
	const listed = JSON.parse(
		(await server.handleLine(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }))) ??
			'null',
	);
	assert.deepEqual(
		listed.result.tools.map((tool: { name: string }) => tool.name),
		emailTools.map((tool) => tool.name),
	);
});

test('cached folders and search work offline through the aligned handlers', async () => {
	const db = await openEmailDb(':memory:');
	try {
		const account = upsertAccount(db, { host: 'example.com', port: 993, username: 'reader' });
		const folder = upsertFolder(db, { accountId: account.id, path: 'INBOX' });
		insertMessage(db, {
			folderId: folder.id,
			uid: 42,
			messageId: '<tea@example.com>',
			inReplyTo: null,
			references: [],
			threadId: null,
			subject: 'Jasmine tea',
			from: null,
			to: [],
			cc: [],
			bcc: [],
			replyTo: null,
			date: null,
			receivedAt: '2026-01-01',
			envelopeFrom: null,
			envelopeTo: [],
			flags: [],
			labels: [],
			size: null,
			bodyStructure: null,
			hasAttachments: false,
			modSeq: null,
		});
		const search = emailSurfaceTools.find((tool) => tool.name === 'mail_search');
		assert.ok(search);
		assert.deepEqual(
			await search.handler(db, { query: 'jasmine' }),
			await emailTools
				.find((tool) => tool.name === 'mail_search')
				?.handler(
					{ read: (await import('../read.ts')).createReadSurface(db, account.id) } as never,
					{ query: 'jasmine' },
				),
		);
		const result = (await search.handler(db, { query: 'jasmine' })) as {
			ok: boolean;
			data: { entities: { id: string }[] };
		};
		assert.equal(result.ok, true);
		assert.equal(result.data.entities[0]?.id, '42');
	} finally {
		db.close();
	}
});

test('network tools return actionable account errors without crashing', async () => {
	const directory = mkdtempSync(join(tmpdir(), 'email-surface-config-'));
	const keys = [
		'EMAIL_CONFIG_DIR',
		'EMAIL_ACCOUNT',
		'EMAIL_IMAP_HOST',
		'EMAIL_SMTP_HOST',
		'EMAIL_USER',
		'EMAIL_PASS',
		'EMAIL_ACCESS_TOKEN',
	];
	const saved = keys.map((key) => process.env[key]);
	const db = await openEmailDb(':memory:');
	try {
		for (const key of keys) delete process.env[key];
		process.env.EMAIL_CONFIG_DIR = directory;
		const tool = emailSurfaceTools.find((tool) => tool.name === 'mail_sync');
		assert.ok(tool);
		const result = (await tool.handler(db, { action: 'connect' })) as {
			ok: boolean;
			summary: string;
			next: { message: string }[];
		};
		assert.equal(result.ok, false);
		assert.match(result.summary, /No accounts configured/);
		assert.match(result.next[0]?.message ?? '', /email account add/);
	} finally {
		db.close();
		keys.forEach((key, i) => {
			const value = saved[i];
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		});
		rmSync(directory, { recursive: true, force: true });
	}
});

test('annotations conservatively describe every mixed-operation tool', () => {
	const options = emailMcpOptions(() => {
		throw new Error('unused');
	});
	for (const tool of emailSurfaceTools) {
		assert.deepEqual(options.annotations?.(tool), {
			readOnlyHint: false,
			destructiveHint: ['mail_organize', 'mail_compose'].includes(tool.name),
			idempotentHint: false,
			openWorldHint: true,
		});
	}
});

test('stdio lists tools and reads folders from the supplied cache through EOF', async (t) => {
	const db = await openEmailDb(':memory:');
	t.after(() => db.close());
	const account = upsertAccount(db, { host: 'local', port: 993, username: 'reader' });
	upsertFolder(db, { accountId: account.id, path: 'Receipts' });
	const requests = [
		{ method: 'initialize', params: { protocolVersion: '2025-11-25' } },
		{ method: 'tools/list' },
		{ method: 'tools/call', params: { name: 'mail_read', arguments: { view: 'folders' } } },
	];
	const input = Readable.from(
		requests.map((request, i) => JSON.stringify({ jsonrpc: '2.0', id: i + 1, ...request }) + '\n'),
	);
	let text = '';
	const output = new Writable({
		write(chunk, _encoding, done) {
			text += String(chunk);
			done();
		},
	});
	t.mock.getter(process, 'stdin', () => input);
	t.mock.getter(process, 'stdout', () => output);
	await serveEmailMcp({ db });
	const [init, list, read] = text
		.trim()
		.split('\n')
		.map((line) => JSON.parse(line));
	assert.equal(init.result.serverInfo.name, 'ghostpaw-email');
	assert.deepEqual(
		list.result.tools.map((tool: { name: string }) => tool.name),
		emailTools.map((tool) => tool.name),
	);
	assert.equal(read.result.structuredContent.data.entities[0].id, 'Receipts');
	assert.ok(db.prepare('SELECT 1').get());
});

test('a live folder refresh populates the supplied cache and disconnects', async (t) => {
	const db = await openEmailDb(':memory:');
	const env = { ...process.env };
	t.after(() => {
		db.close();
		process.env = env;
	});
	for (const key of Object.keys(env)) if (key.startsWith('EMAIL_')) delete process.env[key];
	Object.assign(process.env, {
		EMAIL_IMAP_HOST: 'fake',
		EMAIL_SMTP_HOST: 'fake',
		EMAIL_USER: 'reader',
		EMAIL_PASS: 'pw',
	});
	const connect = t.mock.method(ImapSession.prototype, 'connect', async () => {});
	const disconnect = t.mock.method(ImapSession.prototype, 'disconnect', async () => {});
	t.mock.method(ImapSession.prototype, 'listFolders', async () => [defaultFolder]);
	const tool = emailSurfaceTools.find((tool) => tool.name === 'mail_read');
	assert.ok(tool);
	const result = (await tool.handler(db, { view: 'folders', refresh: true })) as {
		ok: boolean;
		data: { entities: { id: string }[] };
	};
	assert.equal(result.ok, true);
	assert.equal(result.data.entities[0]?.id, 'INBOX');
	const [account] = listAccounts(db);
	assert.ok(account);
	assert.equal(account.username, 'reader');
	assert.deepEqual(
		listFolders(db, account.id).map((f) => f.path),
		['INBOX'],
	);
	assert.equal(connect.mock.callCount(), 1);
	assert.equal(disconnect.mock.callCount(), 1);
});
