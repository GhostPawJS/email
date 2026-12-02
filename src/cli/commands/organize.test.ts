import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { commandFixture } from '../../test/command_fixture.ts';
import { CliError } from '../errors.ts';
import { organizeCommand } from './organize.ts';

// ─── UID list parsing ─────────────────────────────────────────────────────────

function parseUids(raw: string | undefined, action: string): number[] {
	if (!raw) throw new CliError('missing_required_flag', `--uids is required for action: ${action}`);
	return raw.split(',').map((s) => {
		const n = parseInt(s.trim(), 10);
		if (!Number.isFinite(n) || n <= 0) {
			throw new CliError(
				'invalid_flag_value',
				`--uids must be comma-separated positive integers. Got: "${s.trim()}"`,
			);
		}
		return n;
	});
}

describe('organize command — UID parsing', () => {
	it('parses comma-separated UIDs', () => {
		assert.deepEqual(parseUids('1,2,3', 'star'), [1, 2, 3]);
	});

	it('parses single UID', () => {
		assert.deepEqual(parseUids('42', 'archive'), [42]);
	});

	it('trims whitespace around UIDs', () => {
		assert.deepEqual(parseUids('1, 2, 3', 'trash'), [1, 2, 3]);
	});

	it('throws missing_required_flag when undefined', () => {
		assert.throws(
			() => parseUids(undefined, 'star'),
			(e) => e instanceof CliError && e.code === 'missing_required_flag',
		);
	});

	it('throws invalid_flag_value for non-numeric UID', () => {
		assert.throws(
			() => parseUids('1,abc,3', 'star'),
			(e) => e instanceof CliError && e.code === 'invalid_flag_value',
		);
	});

	it('throws invalid_flag_value for zero UID', () => {
		assert.throws(
			() => parseUids('0', 'archive'),
			(e) => e instanceof CliError && e.code === 'invalid_flag_value',
		);
	});
});

// ─── kebab→snake action mapping ───────────────────────────────────────────────

describe('organize command — action mapping', () => {
	const KEBAB_TO_SNAKE: Record<string, string> = {
		'mark-read': 'mark_read',
		'mark-unread': 'mark_unread',
		star: 'star',
		unstar: 'unstar',
		'mark-answered': 'mark_answered',
		copy: 'copy',
		move: 'move',
		archive: 'archive',
		trash: 'trash',
		junk: 'junk',
		'not-junk': 'not_junk',
		'set-labels': 'set_labels',
		'add-labels': 'add_labels',
		'remove-labels': 'remove_labels',
		'create-folder': 'create_folder',
		'rename-folder': 'rename_folder',
		'delete-folder': 'delete_folder',
		'subscribe-folder': 'subscribe_folder',
		'unsubscribe-folder': 'unsubscribe_folder',
	};

	for (const [kebab, snake] of Object.entries(KEBAB_TO_SNAKE)) {
		it(`maps ${kebab} → ${snake}`, () => {
			// Just verify our mapping table is complete and consistent.
			assert.equal(snake, kebab.replace(/-/g, '_'));
		});
	}
});

it('dispatches message and folder actions and reports the affected messages or folders', async (t) => {
	const { run, ctx } = commandFixture(t);
	const source = ['--folder', 'INBOX', '--uids', '5, 9'];
	const labels = t.mock.method(ctx.write, 'addLabels');
	const cases: [string, string[], RegExp][] = [
		['mark-read', source, /2 message\(s\) as read/],
		['mark-unread', source, /as unread/],
		['star', source, /Starred 2/],
		['unstar', source, /Unstarred 2/],
		['mark-answered', source, /as answered/],
		['archive', source, /Archived 2/],
		['trash', source, /2 message\(s\) to Trash/],
		['junk', source, /to Junk/],
		['not-junk', [...source, '--destination', 'INBOX'], /as not junk/],
		['copy', [...source, '--destination', 'Later'], /Copied 2 message\(s\) to Later/],
		['move', [...source, '--destination', 'Later'], /Moved 2 message\(s\) to Later/],
		...['set-labels', 'add-labels', 'remove-labels'].map((a): [string, string[], RegExp] => [
			a,
			[...source, '--labels', 'one, , two'],
			/labels \[one, two\]/,
		]),
		['create-folder', ['--path', 'Later'], /"Later" created/],
		['delete-folder', ['--path', 'Later'], /"Later" deleted/],
		['subscribe-folder', ['--path', 'Later'], /Subscribed to folder "Later"/],
		['unsubscribe-folder', ['--path', 'Later'], /Unsubscribed from folder "Later"/],
		['rename-folder', ['--old-path', 'Later', '--new-path', 'Now'], /from "Later" to "Now"/],
	];
	for (const [action, args, summary] of cases) {
		const result = await run(organizeCommand, action, ...args, '--json');
		const data = JSON.parse(result.stdout);
		assert.equal(data.outcome, 'success', data.summary);
		assert.match(data.summary, summary);
	}
	assert.deepEqual(labels.mock.calls[0]?.arguments, ['INBOX', [5, 9], ['one', 'two']]);
});

it('reports flag and action errors before dispatch', async (t) => {
	const { run } = commandFixture(t);
	for (const [args, msg] of [
		[['bad'], 'Unknown action'],
		[['star'], '--folder'],
		[['star', '--folder', 'F'], '--uids'],
		[['star', '--folder', 'F', '--uids', '1,0'], 'positive integers'],
		[['star', '--folder', 'F', '--uids', '5junk'], 'positive integers'],
		[['star', '--folder', 'F', '--uids', '1.5'], 'positive integers'],
		[['move', '--folder', 'F', '--uids', '1'], '--destination'],
		[['add-labels', '--folder', 'F', '--uids', '1'], '--labels'],
		[['create-folder'], '--path'],
		[['rename-folder'], '--old-path'],
		[['rename-folder', '--old-path', 'A'], '--new-path'],
	] as const) {
		const result = await run(organizeCommand, ...args, '--json');
		assert.equal(result.code, 1);
		const data = JSON.parse(result.stdout);
		assert.equal(data.outcome, 'error');
		assert.ok(data.summary.includes(msg), data.summary);
	}
});
