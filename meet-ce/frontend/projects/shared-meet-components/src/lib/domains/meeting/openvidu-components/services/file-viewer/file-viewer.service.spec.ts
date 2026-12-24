import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Subject } from 'rxjs';
import { MeetChatChannel, MeetChatFile } from '@openvidu-meet/typings';
import { ChatMessage } from '../../models/chat.model';
import { SidenavMode } from '../../models/layout/layout.model';
import { ChatService } from '../chat/chat.service';
import { PanelService } from '../panel/panel.service';
import { FileViewerService } from './file-viewer.service';

const file = (name: string): MeetChatFile => ({
	fileId: `id-${name}`,
	name,
	mimeType: 'application/pdf',
	size: 10
});
const files = [file('slides.pdf'), file('panel.png'), file('notes.md')];

describe('FileViewerService', () => {
	let service: FileViewerService;
	let shown: ReturnType<typeof signal<ChatMessage[]>>;
	let readable: ReturnType<typeof signal<MeetChatChannel[]>>;
	let deleted: ReturnType<typeof signal<boolean>>;
	let deletionReceived: Subject<{ channel: MeetChatChannel; key: string }>;
	let fileDeletionReceived: Subject<{ channel: MeetChatChannel; fileId: string }>;
	let deletedFiles: ReturnType<typeof signal<string[]>>;
	let message: ChatMessage;

	const flush = () => TestBed.tick();

	beforeEach(() => {
		message = { messageId: 'm1', identity: 'alice', message: '', files } as ChatMessage;
		shown = signal([message]);
		readable = signal<MeetChatChannel[]>(['all', 'moderators']);
		deleted = signal(false);
		deletionReceived = new Subject();
		fileDeletionReceived = new Subject();
		deletedFiles = signal<string[]>([]);
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{
					provide: ChatService,
					useValue: {
						readableChannels: readable,
						stateOf: () => ({ messages: shown }),
						isDeleted: () => deleted(),
						deletionReceived$: deletionReceived.asObservable(),
						fileDeletionReceived$: fileDeletionReceived.asObservable(),
						filesOf: (shownMessage: ChatMessage) =>
							shownMessage.files?.map((entry) =>
								deletedFiles().includes(entry.fileId) ? { ...entry, deleteDate: 1 } : entry
							)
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

	const deleteFile = (fileId: string) => {
		deletedFiles.update((ids) => [...ids, fileId]);
		fileDeletionReceived.next({ channel: 'all', fileId });
		flush();
	};

	it('closes when the file it shows is deleted', () => {
		service.open(message, 1);

		deleteFile(files[0].fileId);

		expect(service.file()).toBe(files[1]);
		expect(service.index()).toBe(0);

		deleteFile(files[1].fileId);

		expect(service.file()).toBeUndefined();
	});

	it('moves past the deleted files of the message and does not count them', () => {
		deletedFiles.set([files[1].fileId]);
		service.open(message, 0);

		expect(service.files()).toEqual([files[0], files[2]]);

		service.move(1);

		expect(service.file()).toBe(files[2]);
		expect([service.index(), service.files().length]).toEqual([1, 2]);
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

	describe('opened from the list of shared files', () => {
		it('shows that file alone, with no other to move to', () => {
			service.openListed(files[1], 'alice|m1', 'all');

			expect(service.file()).toBe(files[1]);
			expect(service.files()).toEqual([files[1]]);
			expect(service.index()).toBe(0);

			service.move(1);
			service.move(-1);

			expect(service.file()).toBe(files[1]);
		});

		it('stays open while the chat shows none of its messages, as a file of a message not loaded does', () => {
			shown.set([]);
			service.openListed(files[0], 'alice|old', 'all');
			flush();

			expect(service.file()).toBe(files[0]);
		});

		it('closes when the message that holds the file is deleted, even if the chat has not loaded it', () => {
			shown.set([]);
			service.openListed(files[0], 'alice|old', 'all');
			flush();

			deletionReceived.next({ channel: 'all', key: 'alice|other' });

			expect(service.file()).toBe(files[0]);

			deletionReceived.next({ channel: 'all', key: 'alice|old' });

			expect(service.file()).toBeUndefined();
		});

		it('closes when its file is deleted, even if the chat has not loaded its message', () => {
			shown.set([]);
			service.openListed(files[0], 'alice|old', 'all');
			flush();

			fileDeletionReceived.next({ channel: 'all', fileId: files[1].fileId });

			expect(service.file()).toBe(files[0]);

			fileDeletionReceived.next({ channel: 'all', fileId: files[0].fileId });

			expect(service.file()).toBeUndefined();
		});

		it('closes when the participant stops reading the chat of its message', () => {
			service.openListed(files[0], 'alice|old', 'moderators');
			flush();

			readable.set(['all']);
			flush();

			expect(service.file()).toBeUndefined();
		});
	});

	describe('beside the videos', () => {
		it('leaves the videos in a column, a fifth of the area within 180 and 280 px, while a file is open', () => {
			service.areaWidth.set(1000);

			expect(service.besideVideos()).toBeFalse();

			service.open(message, 0);

			expect(service.besideVideos()).toBeTrue();
			expect(service.columnWidth()).toBe(200);

			service.areaWidth.set(700);

			expect(service.columnWidth()).toBe(180);

			service.areaWidth.set(1800);

			expect(service.columnWidth()).toBe(280);
		});

		it('covers the videos where the viewer would get under 480 px beside the column', () => {
			service.open(message, 0);
			service.areaWidth.set(659);

			expect(service.besideVideos()).toBeFalse();

			service.areaWidth.set(660);

			expect(service.besideVideos()).toBeTrue();
		});

		it('covers the videos where the side panel covers the meeting', () => {
			service.open(message, 0);
			service.areaWidth.set(1000);
			TestBed.inject(PanelService).sidenavMode.set(SidenavMode.OVER);

			expect(service.besideVideos()).toBeFalse();
		});

		it('gives the videos the whole area back when the viewer closes', () => {
			service.open(message, 0);
			service.areaWidth.set(1000);
			service.close();

			expect(service.besideVideos()).toBeFalse();
		});
	});
});
