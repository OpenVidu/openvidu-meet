/** How many bytes of a file's start its content is checked against. */
export const FILE_HEAD_BYTES = 4096;

const OCTET_STREAM = 'application/octet-stream';

type HeadCheck = (head: Buffer) => boolean;

const startsWith =
	(signature: string | number[], offset = 0): HeadCheck =>
	(head) => {
		const bytes = typeof signature === 'string' ? Buffer.from(signature, 'latin1') : Buffer.from(signature);
		return head.length >= offset + bytes.length && head.subarray(offset, offset + bytes.length).equals(bytes);
	};

const anyOf =
	(...checks: HeadCheck[]): HeadCheck =>
	(head) =>
		checks.some((check) => check(head));

const allOf =
	(...checks: HeadCheck[]): HeadCheck =>
	(head) =>
		checks.every((check) => check(head));

const zip = startsWith('PK');
const riff = (form: string) => allOf(startsWith('RIFF'), startsWith(form, 8));
const isoMedia = anyOf(...['ftyp', 'moov', 'mdat', 'wide', 'free'].map((box) => startsWith(box, 4)));
const utf16Mark = anyOf(startsWith([0xff, 0xfe]), startsWith([0xfe, 0xff]));
const text: HeadCheck = (head) => utf16Mark(head) || !head.includes(0);
const mp3: HeadCheck = anyOf(
	startsWith('ID3'),
	(head) => head.length >= 2 && head[0] === 0xff && (head[1] & 0xe0) === 0xe0
);

const OOXML = (mimeType: string) => ({ mimeType, matches: zip });

/** The MIME type of each extension Meet knows and the check of the start of the content that proves it. */
const KNOWN_TYPES: Record<string, { mimeType: string; matches: HeadCheck }> = {
	pdf: { mimeType: 'application/pdf', matches: startsWith('%PDF-') },
	txt: { mimeType: 'text/plain', matches: text },
	md: { mimeType: 'text/markdown', matches: text },
	csv: { mimeType: 'text/csv', matches: text },
	docx: OOXML('application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
	xlsx: OOXML('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
	pptx: OOXML('application/vnd.openxmlformats-officedocument.presentationml.presentation'),
	odt: OOXML('application/vnd.oasis.opendocument.text'),
	ods: OOXML('application/vnd.oasis.opendocument.spreadsheet'),
	odp: OOXML('application/vnd.oasis.opendocument.presentation'),
	zip: OOXML('application/zip'),
	png: { mimeType: 'image/png', matches: startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
	jpg: { mimeType: 'image/jpeg', matches: startsWith([0xff, 0xd8, 0xff]) },
	jpeg: { mimeType: 'image/jpeg', matches: startsWith([0xff, 0xd8, 0xff]) },
	gif: { mimeType: 'image/gif', matches: anyOf(startsWith('GIF87a'), startsWith('GIF89a')) },
	webp: { mimeType: 'image/webp', matches: riff('WEBP') },
	mp4: { mimeType: 'video/mp4', matches: isoMedia },
	mov: { mimeType: 'video/quicktime', matches: isoMedia },
	m4a: { mimeType: 'audio/mp4', matches: isoMedia },
	webm: { mimeType: 'video/webm', matches: startsWith([0x1a, 0x45, 0xdf, 0xa3]) },
	ogg: { mimeType: 'audio/ogg', matches: startsWith('OggS') },
	wav: { mimeType: 'audio/wav', matches: riff('WAVE') },
	mp3: { mimeType: 'audio/mpeg', matches: mp3 }
};

/** The extension of a file name in lower case, empty when it has none. */
export const fileExtensionOf = (name: string): string => {
	const dot = name.lastIndexOf('.');
	return dot <= 0 ? '' : name.slice(dot + 1).toLowerCase();
};

/** The MIME type of an extension, `application/octet-stream` when Meet does not know it. */
export const mimeTypeOfExtension = (extension: string): string => KNOWN_TYPES[extension]?.mimeType ?? OCTET_STREAM;

/** Whether the start of a file's content is what its extension says; an extension Meet does not know has no check. */
export const headMatchesExtension = (extension: string, head: Buffer): boolean =>
	KNOWN_TYPES[extension]?.matches(head) ?? true;

const MAX_NAME_BYTES = 255;

/**
 * The name a client sent, percent-decoded, without control characters or the folder it came from, and shortened
 * to 255 bytes keeping its extension.
 */
export const normalizeFileName = (encodedName: string): string => {
	let decoded: string;

	try {
		decoded = decodeURIComponent(encodedName);
	} catch {
		decoded = encodedName;
	}

	const name = decoded
		// eslint-disable-next-line no-control-regex
		.replace(/[\u0000-\u001f\u007f]/g, '')
		.split(/[\\/]/)
		.pop()!
		.trim();

	if (Buffer.byteLength(name) <= MAX_NAME_BYTES) return name;

	const dot = name.lastIndexOf('.');
	const extension = dot > 0 ? name.slice(dot) : '';
	let stem = dot > 0 ? name.slice(0, dot) : name;

	while (Buffer.byteLength(stem + extension) > MAX_NAME_BYTES) {
		stem = stem.slice(0, -1);
	}

	return stem + extension;
};
