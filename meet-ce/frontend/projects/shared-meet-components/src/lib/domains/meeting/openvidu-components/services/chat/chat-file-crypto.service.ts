import { computed, effect, inject, Service, untracked } from '@angular/core';
import {
	encryptedFileSize,
	MEET_ENCRYPTED_FILE_CHUNK_BYTES,
	MEET_ENCRYPTED_FILE_HEADER_BYTES,
	MEET_ENCRYPTED_FILE_TAG_BYTES,
	type MeetChatFile
} from '@openvidu-meet/typings';
import { MeetingContextService } from '../../../services/meeting-context.service';
import { MeetingUiConfigService } from '../config/meeting-ui-config.service';

/** What an encrypted file is bound to: the name, type and size its message carries. */
export type EncryptedFileMeta = Pick<MeetChatFile, 'name' | 'mimeType' | 'sizeBytes'>;

/** What an encrypted object holds: the file, or its preview. */
export type EncryptedFileKind = 'file' | 'preview';

/** Bytes of a chunk as stored: its content and its tag. */
export const SEALED_CHUNK_BYTES = MEET_ENCRYPTED_FILE_CHUNK_BYTES + MEET_ENCRYPTED_FILE_TAG_BYTES;
const MAGIC = 'OVMF';
const VERSION = 1;
const SALT_OFFSET = 8;
const NONCE_PREFIX_OFFSET = 24;
const NONCE_PREFIX_END = 32;
const KEY_ITERATIONS = 100_000;
const KINDS: Record<EncryptedFileKind, number> = { file: 0, preview: 1 };
const encoder = new TextEncoder();

/** Where the sealed chunk `index` starts in the stored file. */
export const encryptedChunkOffset = (index: number): number =>
	MEET_ENCRYPTED_FILE_HEADER_BYTES + index * SEALED_CHUNK_BYTES;

/**
 * Opens the chunks of one encrypted file or preview, each on its own.
 * @internal
 */
export class EncryptedFileReader {
	constructor(
		private readonly header: Uint8Array,
		private readonly key: CryptoKey,
		private readonly binding: Uint8Array,
		private readonly kind: EncryptedFileKind,
		/** How many chunks the stored file holds. */
		readonly chunks: number
	) {}

	/** The sealed chunk `index` of the plain content given. */
	async seal(index: number, plain: ArrayBuffer): Promise<Uint8Array> {
		return new Uint8Array(await crypto.subtle.encrypt(this.algorithmOf(index), this.key, plain));
	}

	/** The content of the sealed chunk `index`; rejects when it was altered, moved or does not belong to this file. */
	async chunk(index: number, sealed: Uint8Array): Promise<Uint8Array> {
		return new Uint8Array(await crypto.subtle.decrypt(this.algorithmOf(index), this.key, sealed as BufferSource));
	}

	private algorithmOf(index: number): AesGcmParams {
		return {
			name: 'AES-GCM',
			iv: this.nonceOf(index) as BufferSource,
			additionalData: aadOf(this.header, index === this.chunks - 1, this.kind, this.binding) as BufferSource
		};
	}

	private nonceOf(index: number): Uint8Array {
		const nonce = new Uint8Array(12);

		nonce.set(this.header.subarray(NONCE_PREFIX_OFFSET, NONCE_PREFIX_END));
		new DataView(nonce.buffer).setUint32(8, index);

		return nonce;
	}
}

const aadOf = (header: Uint8Array, last: boolean, kind: EncryptedFileKind, binding: Uint8Array): Uint8Array => {
	const aad = new Uint8Array(MEET_ENCRYPTED_FILE_HEADER_BYTES + 2 + binding.length);

	aad.set(header);
	aad[MEET_ENCRYPTED_FILE_HEADER_BYTES] = last ? 1 : 0;
	aad[MEET_ENCRYPTED_FILE_HEADER_BYTES + 1] = KINDS[kind];
	aad.set(binding, MEET_ENCRYPTED_FILE_HEADER_BYTES + 2);

	return aad;
};

const bindingOf = async ({ name, mimeType, sizeBytes }: EncryptedFileMeta): Promise<Uint8Array> =>
	new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(`${name}\0${mimeType}\0${sizeBytes}`)));

/**
 * Encrypts and decrypts the files of the chat of an encrypted meeting in the browser (stored format: a header and chunks of
 * 64 KB, each sealed with AES-GCM). The key of a file derives from the meeting's encryption key, which never leaves the
 * browser, and the additional data of each chunk binds it to its place, its kind and the name, type and size of its message.
 * @internal
 */
@Service()
export class ChatFileCryptoService {
	private readonly uiConfig = inject(MeetingUiConfigService);
	private readonly meetingContext = inject(MeetingContextService);

	/** Whether the meeting is encrypted and the participant holds its key. */
	readonly enabled = computed(() => !!this.uiConfig.e2eeKeySignal());

	private meetingKey?: { id: string; key: Promise<CryptoKey> };

	private readonly dropKeyOnLeave = effect(() => {
		if (!this.enabled()) this.meetingKey = undefined;
	});

	/** Seals a file, or a preview, into a blob of `encryptedFileSize` bytes; a chunk is read at a time. */
	async encrypt(content: Blob, meta: EncryptedFileMeta, kind: EncryptedFileKind = 'file'): Promise<Blob> {
		const header = new Uint8Array(MEET_ENCRYPTED_FILE_HEADER_BYTES);

		header.set(encoder.encode(MAGIC));
		header[MAGIC.length] = VERSION;
		crypto.getRandomValues(header.subarray(SALT_OFFSET, NONCE_PREFIX_END));

		const reader = new EncryptedFileReader(
			header,
			await this.fileKey(header),
			await bindingOf(meta),
			kind,
			Math.ceil(content.size / MEET_ENCRYPTED_FILE_CHUNK_BYTES)
		);
		const parts: BlobPart[] = [header];

		for (let index = 0; index < reader.chunks; index++) {
			const start = index * MEET_ENCRYPTED_FILE_CHUNK_BYTES;
			const plain = await content.slice(start, start + MEET_ENCRYPTED_FILE_CHUNK_BYTES).arrayBuffer();

			parts.push((await reader.seal(index, plain)) as BlobPart);
		}

		return new Blob(parts, { type: 'application/octet-stream' });
	}

	/**
	 * Opens the header of a stored file, which `totalBytes` long holds as many chunks as that says. Rejects when the
	 * header is not one of Meet, or when a file whose message says its size is not of the length it implies.
	 */
	async reader(
		header: Uint8Array,
		totalBytes: number,
		meta: EncryptedFileMeta,
		kind: EncryptedFileKind = 'file'
	): Promise<EncryptedFileReader> {
		const valid =
			header.length >= MEET_ENCRYPTED_FILE_HEADER_BYTES &&
			new TextDecoder().decode(header.subarray(0, MAGIC.length)) === MAGIC &&
			header[MAGIC.length] === VERSION &&
			totalBytes > MEET_ENCRYPTED_FILE_HEADER_BYTES &&
			(kind === 'preview' || totalBytes === encryptedFileSize(meta.sizeBytes));

		if (!valid) throw new Error('The file is not encrypted as expected');

		const stored = header.slice(0, MEET_ENCRYPTED_FILE_HEADER_BYTES);

		return new EncryptedFileReader(
			stored,
			await this.fileKey(stored),
			await bindingOf(meta),
			kind,
			Math.ceil((totalBytes - MEET_ENCRYPTED_FILE_HEADER_BYTES) / SEALED_CHUNK_BYTES)
		);
	}

	/** Opens a whole stored file, or preview, into a blob of the given type. */
	async decrypt(
		stored: Uint8Array,
		meta: EncryptedFileMeta,
		type: string,
		kind: EncryptedFileKind = 'file'
	): Promise<Blob> {
		const reader = await this.reader(stored, stored.length, meta, kind);
		const parts: BlobPart[] = [];

		for (let index = 0; index < reader.chunks; index++) {
			const start = encryptedChunkOffset(index);

			parts.push((await reader.chunk(index, stored.subarray(start, start + SEALED_CHUNK_BYTES))) as BlobPart);
		}

		return new Blob(parts, { type });
	}

	private meetingFileKey(): Promise<CryptoKey> {
		const passphrase = untracked(this.uiConfig.e2eeKeySignal);
		const roomId = untracked(this.meetingContext.roomId);

		if (!passphrase || !roomId) throw new Error('There is no encrypted meeting to share files in');

		const id = `${roomId}\0${passphrase}`;

		if (this.meetingKey?.id !== id) this.meetingKey = { id, key: this.derive(passphrase, roomId) };

		return this.meetingKey.key;
	}

	private async derive(passphrase: string, roomId: string): Promise<CryptoKey> {
		const material = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, [
			'deriveBits'
		]);
		const bits = await crypto.subtle.deriveBits(
			{
				name: 'PBKDF2',
				hash: 'SHA-256',
				salt: encoder.encode(`openvidu-meet/chat-file/v1/${roomId}`),
				iterations: KEY_ITERATIONS
			},
			material,
			256
		);

		return crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
	}

	private async fileKey(header: Uint8Array): Promise<CryptoKey> {
		return crypto.subtle.deriveKey(
			{
				name: 'HKDF',
				hash: 'SHA-256',
				salt: header.slice(SALT_OFFSET, NONCE_PREFIX_OFFSET),
				info: encoder.encode('openvidu-meet chat file')
			},
			await this.meetingFileKey(),
			{ name: 'AES-GCM', length: 256 },
			false,
			['encrypt', 'decrypt']
		);
	}
}
