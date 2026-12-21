import { provideZonelessChangeDetection, signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { encryptedFileSize, MEET_ENCRYPTED_FILE_CHUNK_BYTES } from '@openvidu-meet/typings';
import { MeetingContextService } from '../../../services/meeting-context.service';
import { MeetingUiConfigService } from '../config/meeting-ui-config.service';
import {
	ChatFileCryptoService,
	encryptedChunkOffset,
	type EncryptedFileKind,
	type EncryptedFileMeta
} from './chat-file-crypto.service';

const CHUNK = MEET_ENCRYPTED_FILE_CHUNK_BYTES;
const SEALED_CHUNK = CHUNK + 16;

const contentOf = (size: number): Uint8Array<ArrayBuffer> => {
	const content = new Uint8Array(size);

	for (let start = 0; start < size; start += 65536) {
		crypto.getRandomValues(content.subarray(start, Math.min(size, start + 65536)));
	}

	return content;
};

const bytesOf = async (blob: Blob): Promise<Uint8Array<ArrayBuffer>> => new Uint8Array(await blob.arrayBuffer());

describe('ChatFileCryptoService', () => {
	let service: ChatFileCryptoService;
	let passphrase: WritableSignal<string | undefined>;
	let roomId: WritableSignal<string | undefined>;

	const meta = (content: Uint8Array): EncryptedFileMeta => ({
		name: 'plan.pdf',
		mimeType: 'application/pdf',
		sizeBytes: content.length
	});
	const seal = async (content: Uint8Array<ArrayBuffer>, info = meta(content), kind: EncryptedFileKind = 'file') =>
		bytesOf(await service.encrypt(new Blob([content]), info, kind));
	const open = async (stored: Uint8Array<ArrayBuffer>, info: EncryptedFileMeta, kind: EncryptedFileKind = 'file') =>
		bytesOf(await service.decrypt(stored, info, info.mimeType, kind));
	const fails = (promise: Promise<unknown>) => expectAsync(promise).toBeRejected();

	beforeEach(() => {
		passphrase = signal<string | undefined>('correct horse');
		roomId = signal<string | undefined>('room1');
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{ provide: MeetingUiConfigService, useValue: { e2eeKeySignal: passphrase } },
				{ provide: MeetingContextService, useValue: { roomId } }
			]
		});
		service = TestBed.inject(ChatFileCryptoService);
	});

	describe('round trip', () => {
		for (const size of [1, CHUNK - 1, CHUNK, CHUNK + 1, 3 * CHUNK + 1]) {
			it(`gives back a file of ${size} bytes, stored as encryptedFileSize says`, async () => {
				const content = contentOf(size);
				const stored = await seal(content);

				expect(stored.length).toBe(encryptedFileSize(size));
				expect(await open(stored, meta(content))).toEqual(content);
			});
		}

		it('types the decrypted blob with the type it is given', async () => {
			const content = contentOf(10);
			const stored = await seal(content);

			expect((await service.decrypt(stored, meta(content), 'application/pdf')).type).toBe('application/pdf');
		});

		it('seals two files of the same content into different bytes', async () => {
			const content = contentOf(1000);

			expect(await seal(content)).not.toEqual(await seal(content));
		});

		it('seals a preview that opens as a preview and takes its chunks from its length', async () => {
			const content = contentOf(CHUNK + 5);
			const stored = await seal(content, meta(content), 'preview');
			const reader = await service.reader(stored, stored.length, meta(content), 'preview');

			expect(reader.chunks).toBe(2);
			expect(await open(stored, meta(content), 'preview')).toEqual(content);
		});

		it('opens chunks one at a time from their offsets', async () => {
			const content = contentOf(3 * CHUNK + 1);
			const stored = await seal(content);
			const reader = await service.reader(stored.subarray(0, 32), stored.length, meta(content));
			const second = stored.subarray(encryptedChunkOffset(1), encryptedChunkOffset(1) + SEALED_CHUNK);

			expect(reader.chunks).toBe(4);
			expect(await reader.chunk(1, second)).toEqual(content.subarray(CHUNK, 2 * CHUNK));
		});
	});

	describe('what fails to decrypt', () => {
		let content: Uint8Array<ArrayBuffer>;
		let stored: Uint8Array<ArrayBuffer>;

		beforeEach(async () => {
			content = contentOf(3 * CHUNK + 1);
			stored = await seal(content);
		});

		it('a chunk moved to another place', async () => {
			const moved = stored.slice();

			moved.set(stored.subarray(encryptedChunkOffset(1), encryptedChunkOffset(2)), encryptedChunkOffset(2));
			moved.set(stored.subarray(encryptedChunkOffset(2), encryptedChunkOffset(3)), encryptedChunkOffset(1));

			await fails(open(moved, meta(content)));
		});

		it('a chunk taken from another file', async () => {
			const other = await seal(contentOf(content.length));
			const swapped = stored.slice();

			swapped.set(other.subarray(encryptedChunkOffset(1), encryptedChunkOffset(2)), encryptedChunkOffset(1));

			await fails(open(swapped, meta(content)));
		});

		it('a file cut after a chunk', async () => {
			const cut = stored.subarray(0, encryptedChunkOffset(2));

			await fails(open(cut, meta(content)));
			await fails(open(cut, { ...meta(content), sizeBytes: 2 * CHUNK }));
		});

		it('a preview cut after a chunk', async () => {
			const preview = await seal(content, meta(content), 'preview');

			await fails(open(preview.subarray(0, encryptedChunkOffset(2)), meta(content), 'preview'));
		});

		it('a truncated header', async () => {
			await fails(open(stored.subarray(0, 20), meta(content)));
		});

		it("a header that is not Meet's", async () => {
			const foreign = stored.slice();

			foreign[0] = 0;

			await fails(open(foreign, meta(content)));
		});

		it('a header whose salt changed', async () => {
			const altered = stored.slice();

			altered[10] ^= 1;

			await fails(open(altered, meta(content)));
		});

		it('a byte of a chunk that changed', async () => {
			const altered = stored.slice();

			altered[encryptedChunkOffset(3) + 5] ^= 1;

			await fails(open(altered, meta(content)));
		});

		it('a file of the same size sealed by another participant of the meeting, under another name', async () => {
			await fails(open(stored, { ...meta(content), name: 'other.pdf' }));
			await fails(open(stored, { ...meta(content), mimeType: 'text/plain' }));
		});

		it('another file of the same size that the message names', async () => {
			const other = await seal(contentOf(content.length), { ...meta(content), name: 'evil.pdf' });

			await fails(open(other, meta(content)));
		});

		it('a preview served as its file, and a file served as its preview', async () => {
			const preview = await seal(content, meta(content), 'preview');

			await fails(open(preview, meta(content), 'file'));
			await fails(open(stored, meta(content), 'preview'));
		});

		it('a file whose length is not the one its message says', async () => {
			await fails(open(stored, { ...meta(content), sizeBytes: content.length + 1 }));
		});

		it('the same bytes under another passphrase', async () => {
			passphrase.set('another passphrase');

			await fails(open(stored, meta(content)));
		});

		it('the same bytes in another room', async () => {
			roomId.set('room2');

			await fails(open(stored, meta(content)));
		});
	});

	describe('the key of the meeting', () => {
		it('is derived once for the meeting', async () => {
			const derive = spyOn(crypto.subtle, 'deriveBits').and.callThrough();

			await seal(contentOf(10));
			await seal(contentOf(10));

			expect(derive).toHaveBeenCalledTimes(1);
		});

		it('is dropped when the participant leaves and derived again for the next meeting', async () => {
			const derive = spyOn(crypto.subtle, 'deriveBits').and.callThrough();

			await seal(contentOf(10));
			passphrase.set(undefined);
			TestBed.tick();
			passphrase.set('correct horse');
			await seal(contentOf(10));

			expect(derive).toHaveBeenCalledTimes(2);
		});

		it('is not available without an encryption key', async () => {
			passphrase.set(undefined);

			expect(service.enabled()).toBeFalse();
			await fails(service.encrypt(new Blob(['x']), { name: 'a.pdf', mimeType: 'application/pdf', sizeBytes: 1 }));
		});
	});
});
