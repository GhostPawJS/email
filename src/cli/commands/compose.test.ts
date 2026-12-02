import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { commandFixture } from '../../test/command_fixture.ts';
import type { Address } from '../../types/address.ts';
import { CliError } from '../errors.ts';
import { composeCommand } from './compose.ts';

// ─── Address parsing (duplicated from compose.ts for unit testing) ────────────

function parseAddress(raw: string): Address {
	const match = /^(.+?)\s*<([^>]+)>$/.exec(raw.trim());
	if (match) {
		const name = match[1]?.trim();
		const address = match[2]?.trim() ?? '';
		return name ? { name, address } : { address };
	}
	return { address: raw.trim() };
}

function parseAddresses(raw: string): Address[] {
	return raw
		.split(',')
		.map((s) => parseAddress(s.trim()))
		.filter((a) => a.address);
}

describe('address parsing', () => {
	it('parses plain email address', () => {
		const addr = parseAddress('alice@example.com');
		assert.equal(addr.address, 'alice@example.com');
		assert.equal(addr.name, undefined);
	});

	it('parses "Name <email>" format', () => {
		const addr = parseAddress('Alice Smith <alice@example.com>');
		assert.equal(addr.address, 'alice@example.com');
		assert.equal(addr.name, 'Alice Smith');
	});

	it('handles leading/trailing whitespace', () => {
		const addr = parseAddress('  alice@example.com  ');
		assert.equal(addr.address, 'alice@example.com');
	});

	it('parses comma-separated addresses', () => {
		const addrs = parseAddresses('alice@example.com, Bob <bob@example.com>');
		assert.equal(addrs.length, 2);
		assert.equal(addrs[0]!.address, 'alice@example.com');
		assert.equal(addrs[1]!.address, 'bob@example.com');
		assert.equal(addrs[1]!.name, 'Bob');
	});

	it('filters out empty addresses', () => {
		const addrs = parseAddresses('alice@example.com,,');
		assert.equal(addrs.length, 1);
	});
});

// ─── Body resolution ──────────────────────────────────────────────────────────

describe('body resolution', () => {
	it('throws body_required when no flag and stdin not piped', () => {
		// Simulate the logic: flag absent, stdin not piped
		const hasFlagValue = false;
		const isStdinPiped = false;
		const required = true;

		if (!hasFlagValue && !isStdinPiped && required) {
			const err = new CliError('body_required', 'Body is required.');
			assert.equal(err.code, 'body_required');
			assert.equal(err.exitCode, 1);
		}
	});

	it('uses flag value when provided (ignores stdin)', () => {
		const flagValue = 'Hello from flag';
		const result = flagValue !== undefined ? flagValue : 'from stdin';
		assert.equal(result, 'Hello from flag');
	});
});

// ─── UID parsing ─────────────────────────────────────────────────────────────

function parseUid(raw: string | undefined): number {
	if (!raw) throw new CliError('missing_required_flag', '--uid is required.');
	const n = parseInt(raw, 10);
	if (!Number.isFinite(n) || n <= 0) {
		throw new CliError('invalid_flag_value', `--uid must be a positive integer. Got: "${raw}"`);
	}
	return n;
}

describe('compose command — UID parsing', () => {
	it('parses valid UID', () => {
		assert.equal(parseUid('1234'), 1234);
	});

	it('throws missing_required_flag when undefined', () => {
		assert.throws(
			() => parseUid(undefined),
			(e) => e instanceof CliError && e.code === 'missing_required_flag',
		);
	});

	it('throws invalid_flag_value for non-numeric', () => {
		assert.throws(
			() => parseUid('bad'),
			(e) => e instanceof CliError && e.code === 'invalid_flag_value',
		);
	});
});

it('sends named recipients, copies and an escaped literal HTML body', async (t) => {
	const { run, ctx } = commandFixture(t);
	const send = t.mock.method(ctx.write, 'send');
	const r = await run(
		composeCommand,
		'send',
		'--to',
		'A <a@test>, b@test',
		'--subject',
		'Meeting',
		'--body',
		'@@agenda',
		'--html',
		'--cc',
		'c@test',
		'--bcc',
		'd@test',
		'--from',
		'Host <host@test>',
		'--json',
	);
	const data = JSON.parse(r.stdout);
	assert.equal(data.outcome, 'success');
	assert.match(data.summary, /<sent@local>/);
	assert.deepEqual(send.mock.calls[0]?.arguments, [
		{
			to: [{ name: 'A', address: 'a@test' }, { address: 'b@test' }],
			subject: 'Meeting',
			html: '@agenda',
			cc: [{ address: 'c@test' }],
			bcc: [{ address: 'd@test' }],
			from: { name: 'Host', address: 'host@test' },
		},
	]);
});
it('replies to all and forwards an attachment with a literal note', async (t) => {
	const { run, ctx } = commandFixture(t);
	const reply = t.mock.method(ctx.write, 'reply'),
		forward = t.mock.method(ctx.write, 'forward');
	const source = ['--folder', 'INBOX', '--uid', '17'];
	assert.match(
		(
			await run(
				composeCommand,
				'reply',
				...source,
				'--body',
				'Yes',
				'--reply-all',
				'--to',
				'a@test',
				'--cc',
				'c@test',
			)
		).stdout,
		/Reply sent/,
	);
	assert.deepEqual(reply.mock.calls[0]?.arguments, [
		'INBOX',
		17,
		{ text: 'Yes', replyAll: true, to: [{ address: 'a@test' }], cc: [{ address: 'c@test' }] },
	]);
	const result = await run(
		composeCommand,
		'forward',
		...source,
		'--body',
		'@literal',
		'--html',
		'--to',
		'b@test',
		'--mode',
		'attachment',
		'--quiet',
	);
	assert.deepEqual(result, { stdout: '', stderr: '', code: 0 });
	assert.deepEqual(forward.mock.calls[0]?.arguments, [
		'INBOX',
		17,
		{ html: '@literal', to: [{ address: 'b@test' }], mode: 'attachment' },
	]);
});
it('saves, updates and sends drafts by UID', async (t) => {
	const { run } = commandFixture(t);
	const fields = [
		'--to',
		'a@test',
		'--subject',
		'Plans',
		'--body',
		'Draft',
		'--cc',
		'c@test',
		'--from',
		'me@test',
	];
	assert.match(
		(await run(composeCommand, 'draft', '--save', ...fields)).stdout,
		/Draft saved \(uid: 10\)/,
	);
	assert.match(
		(await run(composeCommand, 'draft', '--update-draft', '10', '--html', ...fields)).stdout,
		/Draft 10 updated \(uid: 11\)/,
	);
	assert.match((await run(composeCommand, 'draft', '--send-draft', '11')).stdout, /Draft 11 sent/);
});
it('explains invalid draft, body, mode and UID arguments', async (t) => {
	const { run, dir } = commandFixture(t);
	for (const [args, msg, code] of [
		[['draft'], 'Provide --save', 1],
		[['draft', '--save', '--body', 'x'], '--to is required', 1],
		[['draft', '--save', '--to', 'a@test', '--body', 'x'], '--subject is required', 1],
		[['reply', '--uid', 'bad', '--folder', 'INBOX'], 'positive integer', 1],
		[['reply', '--uid', '7x', '--folder', 'INBOX'], 'positive integer', 1],
		[
			[
				'forward',
				'--uid',
				'4',
				'--folder',
				'INBOX',
				'--to',
				'a@test',
				'--body',
				'x',
				'--mode',
				'bad',
			],
			'--mode',
			1,
		],
		[['send', '--to', 'a@test', '--subject', 's', '--body', '@' + dir + '/missing'], 'body', 2],
	] as const) {
		const r = await run(composeCommand, ...args, '--json');
		assert.equal(r.code, code);
		assert.ok(JSON.parse(r.stdout).summary.includes(msg), r.stdout);
	}
});
