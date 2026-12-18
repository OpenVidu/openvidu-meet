import { deflateSync, crc32 } from 'node:zlib';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import type { TestFile } from './chat-files.helper';

const crcChunk = (type: string, data: Buffer): Buffer => {
	const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
	const length = Buffer.alloc(4);
	const checksum = Buffer.alloc(4);

	length.writeUInt32BE(data.length);
	checksum.writeUInt32BE(crc32(body));

	return Buffer.concat([length, body, checksum]);
};

/** A PNG a browser can draw: a gradient of `width` by `height` pixels. */
export const pngOf = (width = 1200, height = 800): Buffer => {
	const header = Buffer.alloc(13);
	const rows = Buffer.alloc((width * 3 + 1) * height);

	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header.set([8, 2, 0, 0, 0], 8);

	for (let y = 0; y < height; y++) {
		const row = y * (width * 3 + 1);

		for (let x = 0; x < width; x++) {
			rows.set([(x * 255) / width, (y * 255) / height, 128], row + 1 + x * 3);
		}
	}

	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		crcChunk('IHDR', header),
		crcChunk('IDAT', deflateSync(rows)),
		crcChunk('IEND', Buffer.alloc(0))
	]);
};

/**
 * A PDF a browser can read with `pages` pages and `size` bytes: its pages are at the start and its table of
 * contents at the end, with nothing but zeros between them, as a big document whose first page is cheap to reach.
 */
export const pdfOf = (name: string, pages: number, size = 0): TestFile => {
	const objects = ['<< /Type /Catalog /Pages 2 0 R >>'];
	const pageIds = Array.from({ length: pages }, (_, index) => 4 + index * 2);

	objects.push(
		`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages} >>`,
		'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
	);

	for (const [index, id] of pageIds.entries()) {
		const content = `BT /F1 48 Tf 72 700 Td (Page ${index + 1}) Tj ET`;

		objects.push(
			`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${id + 1} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
			`<< /Length ${content.length} >>\nstream\n${content}\nendstream`
		);
	}

	let head = '%PDF-1.4\n';
	const offsets = objects.map((object, index) => {
		const offset = head.length;

		head += `${index + 1} 0 obj\n${object}\nendobj\n`;

		return offset;
	});
	const table = (xref: number) =>
		`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}` +
		`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
	const total = Math.max(size, head.length + table(0).length + 10);
	const tail = table(total - table(total).length);

	return {
		name,
		size: total,
		head: Buffer.from(head, 'latin1'),
		tail: Buffer.from(tail, 'latin1')
	};
};

/** A Markdown, text or CSV file the test hands to the chat with the text it holds. */
export const textFile = (name: string, text: string): TestFile => ({
	name,
	size: Buffer.byteLength(text),
	head: Buffer.from(text)
});

/** A short WebM video, one a Chromium plays. */
export const videoFile = (name = 'demo.webm'): TestFile => {
	const head = readFileSync(path.resolve(__dirname, '../assets/video/clip.webm'));

	return { name, size: head.length, head };
};

/** The viewer of the meeting, and what is in it. */
export const viewer = (page: Page) => page.locator('ov-file-viewer .viewer');

export const viewerName = (page: Page) => viewer(page).locator('.viewer-name');

/** The preview of a file in a message of the open chat. */
export const filePreview = (page: Page, name: string) =>
	page.locator('#chat-container ov-chat-file .file-preview').filter({ has: page.locator(`img[alt="${name}"]`) });

export const expectPreviewDrawn = (page: Page, name: string) =>
	expect(filePreview(page, name).locator('img')).toHaveJSProperty('complete', true);

/**
 * The requests a page makes for the content of any file (not its preview), with what the server answered, from the
 * moment it is called: call it before the file is sent. A request without `Range` is the one pdf.js makes to find out
 * the file accepts them, and cancels.
 */
export const trackFileRequests = (page: Page) => {
	const answers: { range: string | undefined; status: number; bytes: number; cancelled: boolean }[] = [];

	page.on('response', async (response) => {
		if (!/\/files\/[^/]+$/.test(new URL(response.url()).pathname)) return;

		const { range } = response.request().headers();
		const contentRange = response.headers()['content-range'] ?? '';
		const [start, end] = (/bytes (\d+)-(\d+)/.exec(contentRange) ?? []).slice(1).map(Number);
		const cancelled = range ? false : (await response.finished().catch(() => new Error('page closed'))) !== null;

		answers.push({ range, status: response.status(), bytes: range ? end - start + 1 : 0, cancelled });
	});

	return answers;
};
