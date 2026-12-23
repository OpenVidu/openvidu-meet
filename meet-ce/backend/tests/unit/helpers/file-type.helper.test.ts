import { describe, expect, it } from '@jest/globals';
import type { MeetChatFileType } from '@openvidu-meet/typings';
import { MEET_CHAT_FILE_TYPE_MIME_TYPES } from '@openvidu-meet/typings';
import {
	FILE_HEAD_BYTES,
	fileExtensionOf,
	headMatchesExtension,
	mimeTypeOfExtension,
	normalizeFileName
} from '@openvidu-meet/typings';
import { imageHeaderOf, isPreviewable } from '../../../src/helpers/file-type.helper.js';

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

const uint16 = (value: number, littleEndian = false) => {
	const buffer = Buffer.alloc(2);

	if (littleEndian) buffer.writeUInt16LE(value);
	else buffer.writeUInt16BE(value);

	return buffer;
};

const pngOf = (width: number, height: number) => {
	const size = Buffer.alloc(8);
	size.writeUInt32BE(width);
	size.writeUInt32BE(height, 4);
	return Buffer.concat([HEADS.png, bytes(0, 0, 0, 13), Buffer.from('IHDR'), size, Buffer.alloc(9)]);
};

/** A JPEG with an EXIF segment before its start-of-frame, as a camera writes it. */
const jpegOf = (width: number, height: number) =>
	Buffer.concat([
		bytes(0xff, 0xd8, 0xff, 0xe1, 0x00, 0x0a, ...Array<number>(8).fill(0)),
		bytes(0xff, 0xc0, 0x00, 0x11, 0x08),
		uint16(height),
		uint16(width),
		Buffer.alloc(10)
	]);

const webpOf = (chunk: 'VP8 ' | 'VP8L' | 'VP8X', width: number, height: number) => {
	const riffHeader = Buffer.concat([Buffer.from('RIFF'), bytes(0, 0, 0, 0), Buffer.from('WEBP'), Buffer.from(chunk)]);
	const chunkSize = bytes(0, 0, 0, 0);

	if (chunk === 'VP8 ') {
		return Buffer.concat([
			riffHeader,
			chunkSize,
			bytes(0, 0, 0, 0x9d, 0x01, 0x2a),
			uint16(width, true),
			uint16(height, true)
		]);
	}

	if (chunk === 'VP8L') {
		const bits = Buffer.alloc(4);
		bits.writeUInt32LE((width - 1) | ((height - 1) << 14));
		return Buffer.concat([riffHeader, chunkSize, bytes(0x2f), bits, Buffer.alloc(8)]);
	}

	const canvas = Buffer.alloc(6);
	canvas.writeUIntLE(width - 1, 0, 3);
	canvas.writeUIntLE(height - 1, 3, 3);
	return Buffer.concat([riffHeader, chunkSize, bytes(0, 0, 0, 0), canvas]);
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

		describe("groups of the list of a chat's files", () => {
			const GROUP_OF_EXTENSION: Record<string, MeetChatFileType | undefined> = {
				pdf: 'documents',
				md: 'documents',
				txt: 'documents',
				csv: 'documents',
				docx: 'documents',
				xlsx: 'documents',
				pptx: 'documents',
				odt: 'documents',
				ods: 'documents',
				odp: 'documents',
				zip: undefined,
				png: 'images',
				jpg: 'images',
				jpeg: 'images',
				gif: 'images',
				webp: 'images',
				mp4: 'multimedia',
				webm: 'multimedia',
				mov: 'multimedia',
				mp3: 'multimedia',
				m4a: 'multimedia',
				ogg: 'multimedia',
				wav: 'multimedia'
			};
			const groupsOf = (mimeType: string) =>
				(Object.keys(MEET_CHAT_FILE_TYPE_MIME_TYPES) as MeetChatFileType[]).filter((group) =>
					MEET_CHAT_FILE_TYPE_MIME_TYPES[group].includes(mimeType)
				);

			it('names a group for every known extension', () => {
				expect(Object.keys(GROUP_OF_EXTENSION).sort()).toEqual(Object.keys(HEADS).sort());
			});

			it.each(Object.entries(GROUP_OF_EXTENSION))(
				'puts .%s in the group %s and in no other',
				(extension, group) => {
					expect(groupsOf(mimeTypeOfExtension(extension))).toEqual(group ? [group] : []);
				}
			);

			it('holds no type that no known extension has', () => {
				const knownMimeTypes = new Set(Object.keys(HEADS).map(mimeTypeOfExtension));

				for (const mimeType of Object.values(MEET_CHAT_FILE_TYPE_MIME_TYPES).flat()) {
					expect(knownMimeTypes.has(mimeType)).toBe(true);
				}
			});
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

		it('drops the characters that change the direction of text', () => {
			expect(normalizeFileName(encodeURIComponent('invoice_‮fdp.zip'))).toBe('invoice_fdp.zip');
			expect(normalizeFileName(encodeURIComponent('⁦a‎b‏c؜⁩.txt'))).toBe('abc.txt');
		});

		it('shortens a name over 255 bytes keeping its extension', () => {
			const name = normalizeFileName(encodeURIComponent(`${'ñ'.repeat(200)}.pdf`));

			expect(Buffer.byteLength(name)).toBeLessThanOrEqual(255);
			expect(name.endsWith('.pdf')).toBe(true);
		});

		it('never cuts a character in half when it shortens a name', () => {
			const name = normalizeFileName(encodeURIComponent(`${'😀'.repeat(70)}.pdf`));

			expect(Buffer.byteLength(name)).toBeLessThanOrEqual(255);
			expect(name).toBe(name.toWellFormed());
			expect(name.endsWith('.pdf')).toBe(true);
		});
	});

	describe('preview image', () => {
		it.each([
			['a PNG', pngOf(480, 270), 'image/png', 480, 270],
			['a JPEG with an EXIF segment', jpegOf(640, 360), 'image/jpeg', 640, 360],
			['a lossy WebP', webpOf('VP8 ', 480, 300), 'image/webp', 480, 300],
			['a lossless WebP', webpOf('VP8L', 321, 200), 'image/webp', 321, 200],
			['an extended WebP', webpOf('VP8X', 1000, 2000), 'image/webp', 1000, 2000]
		])('reads the type and size of %s from its header', (_name, content, mimeType, width, height) => {
			expect(imageHeaderOf(content)).toEqual({ mimeType, width, height });
		});

		it.each([
			['a ZIP', Buffer.from('PK\x03\x04 and the rest of an archive, long enough')],
			['a GIF', Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(30)])],
			['a program', WINDOWS_PROGRAM],
			['text', Buffer.from('this is not an image at all, but it is long enough')],
			['a PNG cut before its size', pngOf(10, 10).subarray(0, 20)],
			['a JPEG without a start-of-frame', bytes(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0, 0, 0xff, 0xda, 0, 2)],
			[
				'a WebP of an unknown chunk',
				Buffer.concat([webpOf('VP8X', 1, 1).subarray(0, 12), Buffer.from('ABCD'), Buffer.alloc(20)])
			]
		])('reads no header from %s', (_name, content) => {
			expect(imageHeaderOf(content)).toBeUndefined();
		});

		it.each([
			['image/png', true],
			['image/jpeg', true],
			['image/gif', true],
			['image/webp', true],
			['application/pdf', true],
			['video/mp4', false],
			['text/markdown', false],
			['application/zip', false]
		])('lets a file of type %s have a preview: %s', (mimeType, previewable) => {
			expect(isPreviewable(mimeType)).toBe(previewable);
		});
	});
});
