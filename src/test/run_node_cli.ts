import { spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// File descriptors keep CLI input and both output channels separate through process exit.
export function runNodeCli(
	args: string[],
	options: { env?: NodeJS.ProcessEnv; input?: string } = {},
) {
	const dir = mkdtempSync(join(process.cwd(), '.cli-io-'));
	const fds: number[] = [];
	try {
		const input = join(dir, 'input'),
			out = join(dir, 'stdout'),
			err = join(dir, 'stderr');
		writeFileSync(input, options.input ?? '');
		for (const [path, mode] of [
			[input, 'r'],
			[out, 'w'],
			[err, 'w'],
		] as const)
			fds.push(openSync(path, mode));
		const child = spawnSync(process.execPath, args, {
			env: options.env ?? process.env,
			stdio: fds,
		});
		if (child.error) throw child.error;
		return {
			status: child.status,
			stdout: readFileSync(out, 'utf8'),
			stderr: readFileSync(err, 'utf8'),
		};
	} finally {
		for (const fd of fds) closeSync(fd);
		rmSync(dir, { recursive: true, force: true });
	}
}
