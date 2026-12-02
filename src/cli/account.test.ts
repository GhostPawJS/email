import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { buildEmailConfig, resolveAccount } from './account.ts';
import { type AccountEntry, loadAccounts, saveAccounts } from './config.ts';
import { CliError } from './errors.ts';

// ─── buildEmailConfig ─────────────────────────────────────────────────────────

const baseAccount: AccountEntry = {
	name: 'work',
	imap: { host: 'imap.example.com', port: 993, tls: true },
	smtp: { host: 'smtp.example.com', port: 587, tls: true },
	auth: { type: 'password', user: 'me@example.com', pass: 'secret' },
};

describe('buildEmailConfig', () => {
	it('maps password auth correctly', () => {
		const config = buildEmailConfig(baseAccount);
		assert.ok('pass' in config.auth);
		assert.equal((config.auth as { user: string; pass: string }).pass, 'secret');
	});

	it('maps oauth2 auth without refreshToken', () => {
		const account: AccountEntry = {
			...baseAccount,
			auth: { type: 'oauth2', user: 'me@example.com', accessToken: 'tok123' },
		};
		const config = buildEmailConfig(account);
		const auth = config.auth as { user: string; accessToken: string; refreshToken?: string };
		assert.equal(auth.accessToken, 'tok123');
		assert.equal(auth.refreshToken, undefined);
	});

	it('maps oauth2 auth with refreshToken', () => {
		const account: AccountEntry = {
			...baseAccount,
			auth: { type: 'oauth2', user: 'me@example.com', accessToken: 'tok', refreshToken: 'ref' },
		};
		const config = buildEmailConfig(account);
		const auth = config.auth as { refreshToken?: string };
		assert.equal(auth.refreshToken, 'ref');
	});

	it('maps sasl auth correctly', () => {
		const account: AccountEntry = {
			...baseAccount,
			auth: { type: 'sasl', mechanism: 'GSSAPI', credentials: { user: 'u' } },
		};
		const config = buildEmailConfig(account);
		const auth = config.auth as { mechanism: string };
		assert.equal(auth.mechanism, 'GSSAPI');
	});

	it('sets storage to db path for account name', () => {
		const config = buildEmailConfig(baseAccount);
		assert.ok(config.storage?.includes('work.db'));
	});

	it('omits tls when undefined', () => {
		const account: AccountEntry = {
			...baseAccount,
			imap: { host: 'imap.example.com', port: 993 },
		};
		const config = buildEmailConfig(account);
		assert.equal(config.imap.tls, undefined);
	});

	it('includes identities when present', () => {
		const account: AccountEntry = {
			...baseAccount,
			identities: [{ name: 'Me', address: 'me@example.com' }],
		};
		const config = buildEmailConfig(account);
		assert.equal(config.identities?.[0]?.address, 'me@example.com');
	});
});

// ─── resolveAccount with env vars ────────────────────────────────────────────

describe('resolveAccount with full env vars (ephemeral account)', () => {
	before(() => {
		process.env['EMAIL_IMAP_HOST'] = 'imap.test.com';
		process.env['EMAIL_SMTP_HOST'] = 'smtp.test.com';
		process.env['EMAIL_USER'] = 'test@test.com';
		process.env['EMAIL_PASS'] = 'testpass';
		// Avoid reading real config file.
		process.env['EMAIL_CONFIG_DIR'] = '/tmp/nonexistent-test-dir-xyz';
	});

	after(() => {
		delete process.env['EMAIL_IMAP_HOST'];
		delete process.env['EMAIL_SMTP_HOST'];
		delete process.env['EMAIL_USER'];
		delete process.env['EMAIL_PASS'];
		delete process.env['EMAIL_CONFIG_DIR'];
	});

	it('synthesizes ephemeral account from env vars when no config exists', async () => {
		const { resolveAccount } = await import('./account.ts');
		const account = resolveAccount();
		assert.equal(account.name, 'env');
		assert.equal(account.imap.host, 'imap.test.com');
		assert.equal(account.smtp.host, 'smtp.test.com');
		assert.equal((account.auth as { user: string }).user, 'test@test.com');
	});
});

describe('resolveAccount errors', () => {
	before(() => {
		process.env['EMAIL_CONFIG_DIR'] = '/tmp/nonexistent-test-dir-xyz';
		delete process.env['EMAIL_IMAP_HOST'];
		delete process.env['EMAIL_SMTP_HOST'];
		delete process.env['EMAIL_USER'];
		delete process.env['EMAIL_PASS'];
	});

	after(() => {
		delete process.env['EMAIL_CONFIG_DIR'];
	});

	it('throws no_config CliError when no config and no env vars', async () => {
		const { resolveAccount } = await import('./account.ts');
		assert.throws(
			() => resolveAccount(),
			(e) => e instanceof CliError && e.code === 'no_config',
		);
	});
});

it('resolves a named account with environment overrides without persisting credentials', (t) => {
	const dir = mkdtempSync(join(process.cwd(), '.account-env-'));
	const previous = { ...process.env };
	t.after(() => {
		process.env = previous;
		rmSync(dir, { recursive: true, force: true });
	});
	for (const key of Object.keys(previous)) if (key.startsWith('EMAIL_')) delete process.env[key];
	process.env.EMAIL_CONFIG_DIR = dir;
	saveAccounts({ version: 1, default: null, accounts: [baseAccount] });
	assert.throws(() => resolveAccount(), { code: 'no_default_account' });
	assert.throws(() => resolveAccount('missing'), { code: 'account_not_found' });
	Object.assign(process.env, {
		EMAIL_ACCOUNT: 'work',
		EMAIL_IMAP_HOST: 'imap.local',
		EMAIL_IMAP_PORT: '1993',
		EMAIL_IMAP_TLS: 'false',
		EMAIL_SMTP_HOST: 'smtp.local',
		EMAIL_SMTP_PORT: 'bad',
		EMAIL_SMTP_TLS: 'true',
		EMAIL_ACCESS_TOKEN: 'token',
		EMAIL_REFRESH_TOKEN: 'refresh',
		EMAIL_USER: 'reader',
	});
	const account = resolveAccount();
	assert.deepEqual(account.imap, { host: 'imap.local', port: 1993, tls: false });
	assert.deepEqual(account.smtp, { host: 'smtp.local', port: 587, tls: true });
	assert.deepEqual(account.auth, {
		type: 'oauth2',
		user: 'reader',
		accessToken: 'token',
		refreshToken: 'refresh',
	});
	delete process.env.EMAIL_REFRESH_TOKEN;
	assert.deepEqual(resolveAccount().auth, { type: 'oauth2', user: 'reader', accessToken: 'token' });
	process.env.EMAIL_PASS = 'temp';
	assert.deepEqual(resolveAccount().auth, { type: 'password', user: 'reader', pass: 'temp' });
	assert.deepEqual(loadAccounts()?.accounts, [baseAccount]);
});
