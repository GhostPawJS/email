import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import type { TestContext } from 'node:test';
import { type ArgsDef, type CommandDef, runCommand } from 'citty';
import { Mailbox } from '../mailbox.ts';
import { makeContext } from './tool_context.ts';

export function commandFixture(t: TestContext) {
	const dir = mkdtempSync(join(process.cwd(), '.command-test-'));
	const env = { ...process.env };
	t.after(() => {
		process.env = env;
		rmSync(dir, { recursive: true, force: true });
	});
	for (const key of Object.keys(env)) if (key.startsWith('EMAIL_')) delete process.env[key];
	Object.assign(process.env, {
		EMAIL_CONFIG_DIR: dir,
		EMAIL_DATA_DIR: dir,
		EMAIL_IMAP_HOST: 'fake',
		EMAIL_SMTP_HOST: 'fake',
		EMAIL_USER: 'reader',
		EMAIL_PASS: 'pw',
		NO_COLOR: '1',
	});
	const ctx = makeContext();
	t.mock.method(Mailbox.prototype, 'connect', async () => {});
	const disconnect = t.mock.method(Mailbox.prototype, 'disconnect', async () => {});
	t.mock.getter(Mailbox.prototype, 'read', () => ctx.read);
	t.mock.getter(Mailbox.prototype, 'write', () => ctx.write);
	t.mock.getter(Mailbox.prototype, 'network', () => ctx.network);
	async function run<T extends ArgsDef>(cmd: CommandDef<T>, ...rawArgs: string[]) {
		const result = { stdout: '', stderr: '', code: 0 };
		const capture = (channel: 'stdout' | 'stderr') => {
			const stream = new Writable({
				write(chunk, _encoding, done) {
					result[channel] += String(chunk);
					done();
				},
			});
			return t.mock.getter(process, channel, () => stream);
		};
		const exitSignal = new Error('CLI exited');
		const exit = t.mock.method(process, 'exit', (value: number) => {
			result.code = value;
			throw exitSignal;
		});
		const out = capture('stdout');
		const err = capture('stderr');
		try {
			await runCommand(cmd, { rawArgs });
		} catch (e) {
			if (e !== exitSignal) throw e;
		} finally {
			exit.mock.restore();
			out.mock.restore();
			err.mock.restore();
		}
		return result;
	}
	return { ctx, run, dir, disconnect };
}
