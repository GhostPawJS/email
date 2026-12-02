import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { extractTextParts } from './extract_text_parts.ts';
import { parseMultipart } from './parse_multipart.ts';

describe('extractTextParts', () => {
	it('extracts text/plain from multipart', () => {
		const body = Buffer.from('--b\r\nContent-Type: text/plain\r\n\r\nHello plain\r\n--b--\r\n');
		const parts = parseMultipart(body, 'b');
		const { textPlain } = extractTextParts(parts);
		assert.ok(textPlain?.includes('Hello plain'));
	});

	it('extracts text/html from multipart', () => {
		const body = Buffer.from('--b\r\nContent-Type: text/html\r\n\r\n<p>hi</p>\r\n--b--\r\n');
		const parts = parseMultipart(body, 'b');
		const { textHtml } = extractTextParts(parts);
		assert.ok(textHtml?.includes('<p>hi</p>'));
	});

	it('returns nulls when no text parts', () => {
		const { textPlain, textHtml } = extractTextParts([]);
		assert.equal(textPlain, null);
		assert.equal(textHtml, null);
	});
});

it('prefers the nested alternative and decodes each transfer encoding and charset', () => {
	const raw = [
		'--outer',
		'Content-Type: multipart/mixed; boundary=m',
		'',
		'--m',
		'Content-Type: text/plain',
		'',
		'ignore this sibling',
		'--m',
		'Content-Type: multipart/alternative; boundary=a',
		'',
		'--a',
		'Content-Type: text/plain; charset="iso-8859-1"',
		'Content-Transfer-Encoding: base64',
		'',
		'Y2Fm6Q==',
		'--a',
		'Content-Type: text/html; charset=unknown-test-charset',
		'Content-Transfer-Encoding: base64',
		'',
		Buffer.from('<b>café</b>').toString('base64'),
		'--a--',
		'--m--',
		'--outer--',
		'',
	].join('\r\n');
	assert.deepEqual(extractTextParts(parseMultipart(Buffer.from(raw), 'outer')), {
		textPlain: 'café',
		textHtml: '<b>café</b>',
	});
});
