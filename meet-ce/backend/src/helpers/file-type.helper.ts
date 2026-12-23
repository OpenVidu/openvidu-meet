import { headMatchesExtension } from '@openvidu-meet/typings';

/** The largest preview of an image or a PDF the server stores, in bytes. */
export const PREVIEW_MAX_BYTES = 512 * 1024;

/** The longest side of a preview the server accepts, in pixels. */
export const PREVIEW_MAX_SIDE_PIXELS = 640;

const PREVIEWABLE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf']);

/** Whether a file of this MIME type may have a preview: an image or a PDF. */
export const isPreviewable = (mimeType: string): boolean => PREVIEWABLE_MIME_TYPES.has(mimeType);

/** An image as its header describes it. */
export interface ImageHeader {
	mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
	width: number;
	height: number;
}

const sizeOfPng = (content: Buffer): Pick<ImageHeader, 'width' | 'height'> | undefined =>
	content.length >= 24 && headMatchesExtension('png', content)
		? { width: content.readUInt32BE(16), height: content.readUInt32BE(20) }
		: undefined;

/** Walks the segments of a JPEG up to its start-of-frame, the one that holds the size. */
const sizeOfJpeg = (content: Buffer): Pick<ImageHeader, 'width' | 'height'> | undefined => {
	if (!headMatchesExtension('jpg', content)) return undefined;

	let offset = 2;

	while (offset + 4 <= content.length && content[offset] === 0xff) {
		const marker = content[offset + 1];

		if (marker === 0xff) {
			offset++;
		} else if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
			offset += 2;
		} else if (marker === 0xda) {
			return undefined;
		} else if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
			return offset + 9 <= content.length
				? { height: content.readUInt16BE(offset + 5), width: content.readUInt16BE(offset + 7) }
				: undefined;
		} else {
			offset += 2 + content.readUInt16BE(offset + 2);
		}
	}

	return undefined;
};

const sizeOfWebp = (content: Buffer): Pick<ImageHeader, 'width' | 'height'> | undefined => {
	if (content.length < 30 || !headMatchesExtension('webp', content)) return undefined;

	switch (content.toString('latin1', 12, 16)) {
		case 'VP8 ':
			return content.subarray(23, 26).equals(Buffer.from([0x9d, 0x01, 0x2a]))
				? { width: content.readUInt16LE(26) & 0x3fff, height: content.readUInt16LE(28) & 0x3fff }
				: undefined;

		case 'VP8L': {
			const bits = content.readUInt32LE(21);
			return content[20] === 0x2f
				? { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }
				: undefined;
		}

		case 'VP8X':
			return { width: content.readUIntLE(24, 3) + 1, height: content.readUIntLE(27, 3) + 1 };

		default:
			return undefined;
	}
};

/**
 * The type and size a PNG, JPEG or WebP image states in its header, whatever its client said it was. Undefined for
 * any other content.
 */
export const imageHeaderOf = (content: Buffer): ImageHeader | undefined => {
	const candidates = [
		['image/png', sizeOfPng],
		['image/jpeg', sizeOfJpeg],
		['image/webp', sizeOfWebp]
	] as const;

	for (const [mimeType, sizeOf] of candidates) {
		const size = sizeOf(content);

		if (size) return { mimeType, ...size };
	}

	return undefined;
};
