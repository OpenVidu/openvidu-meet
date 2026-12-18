import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MeetChatChannel, MeetChatFile } from '@openvidu-meet/typings';
import { ChatMessage } from '../../models/chat.model';
import { ChatService } from '../chat/chat.service';
import { FileViewerService } from './file-viewer.service';

const file = (name: string): MeetChatFile => ({
	fileId: `id-${name}`,
	name,
	mimeType: 'application/pdf',
	sizeBytes: 10
});
const files = [file('slides.pdf'), file('panel.png'), file('notes.md')];

describe('FileViewerService', () => {
	let service: FileViewerService;
	let shown: ReturnType<typeof signal<ChatMessage[]>>;
	let readable: ReturnType<typeof signal<MeetChatChannel[]>>;
	let deleted: ReturnType<typeof signal<boolean>>;
	let message: ChatMessage;

	const flush = () => TestBed.tick();

	beforeEach(() => {
		message = { messageId: 'm1', identity: 'alice', message: '', files } as ChatMessage;
		shown = signal([message]);
		readable = signal<MeetChatChannel[]>(['all', 'moderators']);
		deleted = signal(false);
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{
					provide: ChatService,
					useValue: {
						readableChannels: readable,
						stateOf: () => ({ messages: shown }),
						isDeleted: () => deleted()
					}
				}
			]
		});
		service = TestBed.inject(FileViewerService);
	});

	it('is closed until a file is opened, and then shows it among the files of its message', () => {
		expect(service.file()).toBeUndefined();

		service.open(message, 1);

		expect(service.file()).toBe(files[1]);
		expect(service.index()).toBe(1);
		expect(service.files()).toEqual(files);
	});

	it('does not open a file the message does not have', () => {
		service.open(message, 3);

		expect(service.file()).toBeUndefined();
	});

	it('moves to the next and the previous file, and stops at the ends', () => {
		service.open(message, 0);
		service.move(-1);

		expect(service.index()).toBe(0);

		service.move(1);
		service.move(1);
		service.move(1);

		expect(service.index()).toBe(2);
		expect(service.file()).toBe(files[2]);

		service.move(-1);

		expect(service.index()).toBe(1);
	});

	it('closes', () => {
		service.open(message, 1);
		service.close();

		expect(service.file()).toBeUndefined();
	});

	it('closes when the message that holds the file is deleted', () => {
		service.open(message, 1);
		flush();

		deleted.set(true);
		flush();

		expect(service.file()).toBeUndefined();
	});

	it('closes when the participant stops reading the chat of the message', () => {
		message = { ...message, channel: 'moderators' } as ChatMessage;
		shown.set([message]);
		service.open(message, 0);
		flush();

		readable.set(['all']);
		flush();

		expect(service.file()).toBeUndefined();
	});

	it('closes when the message is no longer in the chat', () => {
		service.open(message, 0);
		flush();

		shown.set([]);
		flush();

		expect(service.file()).toBeUndefined();
	});

	it('stays open while its message is still shown', () => {
		service.open(message, 0);
		flush();

		shown.set([{ ...message } as ChatMessage, { messageId: 'm2' } as ChatMessage]);
		flush();

		expect(service.file()).toBe(files[0]);
	});
});
