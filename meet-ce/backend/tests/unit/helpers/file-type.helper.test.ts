import { describe, expect, it } from '@jest/globals';
import {
	FILE_HEAD_BYTES,
	fileExtensionOf,
	headMatchesExtension,
	mimeTypeOfExtension,
	normalizeFileName
} from '../../../src/helpers/file-type.helper.js';

const bytes = (...values: number[]) => Buffer.from(values);
const padded = (head: Buffer) => Buffer.concat([head, Buffer.alloc(64, 0x41)]);

const HEADS: Record<string, Buffer> = {
	pdf: Buffer.from('%PDF-1.7'),
	txt: Buffer.from('hello'),
	md: Buffer.from('# title'),
	csv: Buffer.from('a,b\n1,2'),
	docx: Buffer.from('PK\x03\x04'),
	xlsx: Buffer.from('PK\x03\x04'),
	pptx: Buffer.from('PK\x03\x04'),
	odt: Buffer.from('PK\x03\x04'),
	ods: Buffer.from('PK\x03\x04'),
	odp: Buffer.from('PK\x03\x04'),
	zip: Buffer.from('PK\x03\x04'),
	png: bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
	jpg: bytes(0xff, 0xd8, 0xff, 0xe0),
	jpeg: bytes(0xff, 0xd8, 0xff, 0xe0),
	gif: Buffer.from('GIF89a'),
	webp: Buffer.concat([Buffer.from('RIFF'), bytes(1, 2, 3, 4), Buffer.from('WEBP')]),
	mp4: Buffer.concat([bytes(0, 0, 0, 0x18), Buffer.from('ftypmp42')]),
	mov: Buffer.concat([bytes(0, 0, 0, 0x14), Buffer.from('ftypqt  ')]),
	m4a: Buffer.concat([bytes(0, 0, 0, 0x18), Buffer.from('ftypM4A ')]),
	webm: bytes(0x1a, 0x45, 0xdf, 0xa3),
	ogg: Buffer.from('OggS'),
	wav: Buffer.concat([Buffer.from('RIFF'), bytes(1, 2, 3, 4), Buffer.from('WAVE')]),
	mp3: Buffer.from('ID3\x03')
};

const WINDOWS_PROGRAM = padded(Buffer.from('MZ\x90\x00'));

describe('file-type helper', () => {
	describe('content check', () => {
		it.each(Object.entries(HEADS))('accepts the content of a .%s file', (extension, head) => {
			expect(headMatchesExtension(extension, padded(head))).toBe(true);
		});

		it.each(Object.keys(HEADS).filter((extension) => !['txt', 'md', 'csv'].includes(extension)))(
			'rejects a program renamed to .%s',
			(extension) => {
				expect(headMatchesExtension(extension, WINDOWS_PROGRAM)).toBe(false);
			}
		);

		it.each(['txt', 'md', 'csv'])('rejects binary content under .%s', (extension) => {
			expect(headMatchesExtension(extension, WINDOWS_PROGRAM)).toBe(false);
		});

		it('accepts UTF-16 text, whose characters carry zero bytes, by its byte order mark', () => {
			expect(headMatchesExtension('txt', Buffer.from('﻿hola', 'utf16le'))).toBe(true);
			expect(headMatchesExtension('txt', Buffer.from('﻿hola', 'utf16le').swap16())).toBe(true);
		});

		it('accepts an mp3 stream that starts with a frame sync instead of a tag', () => {
			expect(headMatchesExtension('mp3', bytes(0xff, 0xfb, 0x90))).toBe(true);
		});

		it('rejects a content shorter than its signature', () => {
			expect(headMatchesExtension('pdf', Buffer.from('%PD'))).toBe(false);
		});

		it('leaves an extension Meet does not know without a check', () => {
			expect(headMatchesExtension('dwg', WINDOWS_PROGRAM)).toBe(true);
		});

		it('checks no more than the first 4 KB', () => {
			expect(FILE_HEAD_BYTES).toBe(4096);
		});
	});

	describe('type of an extension', () => {
		it.each([
			['pdf', 'application/pdf'],
			['jpg', 'image/jpeg'],
			['jpeg', 'image/jpeg'],
			['mp3', 'audio/mpeg'],
			['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document']
		])('gives .%s the type %s', (extension, mimeType) => {
			expect(mimeTypeOfExtension(extension)).toBe(mimeType);
		});

		it('gives an extension Meet does not know application/octet-stream', () => {
			expect(mimeTypeOfExtension('dwg')).toBe('application/octet-stream');
		});

		it('names the extension in lower case, empty when the name has none', () => {
			expect(fileExtensionOf('Report.PDF')).toBe('pdf');
			expect(fileExtensionOf('archive.tar.gz')).toBe('gz');
			expect(fileExtensionOf('README')).toBe('');
			expect(fileExtensionOf('.pdf')).toBe('');
		});
	});

	describe('name', () => {
		it('percent-decodes it', () => {
			expect(normalizeFileName('informe%20a%C3%B1o.pdf')).toBe('informe año.pdf');
		});

		it('keeps a name that is not valid percent-encoding as it came', () => {
			expect(normalizeFileName('100%.pdf')).toBe('100%.pdf');
		});

		it('drops the folder it came from and the control characters', () => {
			expect(normalizeFileName('..%2F..%2Fetc%2Fpass%00wd.txt')).toBe('passwd.txt');
			expect(normalizeFileName('C%3A%5Cusers%5Cme%5Cplan.pdf')).toBe('plan.pdf');
		});

		it('shortens a name over 255 bytes keeping its extension', () => {
			const name = normalizeFileName(encodeURIComponent(`${'ñ'.repeat(200)}.pdf`));

			expect(Buffer.byteLength(name)).toBeLessThanOrEqual(255);
			expect(name.endsWith('.pdf')).toBe(true);
		});
	});
});
