import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MeetChatFileEntry, MeetParticipantType } from '@openvidu-meet/typings';
import { TranslateService } from '../../../../shared/services/i18n/translate.service';
import { RoomFilesService } from '../../services/room-files.service';
import { RoomFilePreviewData, RoomFilePreviewDialogComponent } from './room-file-preview-dialog.component';

describe('RoomFilePreviewDialogComponent', () => {
	let fixture: ComponentFixture<RoomFilePreviewDialogComponent>;
	let roomFiles: jasmine.SpyObj<RoomFilesService>;
	let dialogRef: jasmine.SpyObj<MatDialogRef<RoomFilePreviewDialogComponent>>;
	let data: RoomFilePreviewData;

	const entry = (name: string, mimeType: string): MeetChatFileEntry => ({
		file: { fileId: `id-${name}`, name, mimeType, size: 2048 },
		messageId: `message-${name}`,
		meetingId: 'meeting-1',
		channel: 'moderators',
		sendDate: Date.UTC(2026, 11, 22, 10, 12),
		sender: { participantIdentity: 'lucia', participantName: 'Lucía', type: MeetParticipantType.USER }
	});

	const element = <T extends HTMLElement>(selector: string) =>
		fixture.nativeElement.querySelector(selector) as T | null;
	const text = (selector: string) => element(selector)!.textContent!.replace(/\s+/g, ' ').trim();

	const click = async (id: string) => {
		element(`#${id}`)!.click();
		await fixture.whenStable();
	};

	const render = async (fileId: string) => {
		data.fileId = fileId;
		fixture = TestBed.createComponent(RoomFilePreviewDialogComponent);
		await fixture.whenStable();
	};

	beforeEach(() => {
		data = {
			roomId: 'room-1',
			entries: [entry('demo.mp4', 'video/mp4'), entry('nota.mp3', 'audio/mpeg')],
			fileId: '',
			download: jasmine.createSpy('download'),
			delete: jasmine.createSpy('delete')
		};
		roomFiles = jasmine.createSpyObj<RoomFilesService>('RoomFilesService', ['fileUrl', 'isAvailable']);
		roomFiles.fileUrl.and.callFake((_roomId, fileId) => `data:,${fileId}`);
		roomFiles.isAvailable.and.resolveTo(true);
		dialogRef = jasmine.createSpyObj('MatDialogRef', ['close']);

		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{ provide: MAT_DIALOG_DATA, useValue: data },
				{ provide: MatDialogRef, useValue: dialogRef },
				{ provide: RoomFilesService, useValue: roomFiles },
				{
					provide: TranslateService,
					useValue: {
						translate: (key: string, params?: object) =>
							params ? `${key} ${JSON.stringify(params)}` : key,
						translationsLoaded: () => 0,
						locale: 'en'
					}
				}
			]
		});
	});

	it('shows the file with its name, sender, chat, date and size, and plays a video', async () => {
		await render('id-demo.mp4');

		expect(text('h2')).toBe('demo.mp4');
		expect(text('.details')).toContain('Lucía · ROOMS.FILES.PREVIEW_CHAT_MODERATORS · Dec 22, 2026');
		expect(text('.details')).toContain('2 KB');
		expect(element<HTMLVideoElement>('video')!.getAttribute('src')).toBe('data:,id-demo.mp4');
	});

	it('moves between the files with its arrows', async () => {
		await render('id-demo.mp4');
		expect(element<HTMLButtonElement>('#preview-previous-btn')!.disabled).toBeTrue();

		await click('preview-next-btn');

		expect(text('h2')).toBe('nota.mp3');
		expect(element('audio')).not.toBeNull();
		expect(element('video')).toBeNull();
		expect(text('.position')).toBe('ROOMS.FILES.PREVIEW_POSITION {"index":2,"total":2}');
		expect(element<HTMLButtonElement>('#preview-next-btn')!.disabled).toBeTrue();
	});

	it('moves between the files with the arrow keys, except from a player', async () => {
		await render('id-demo.mp4');

		const press = async (target: HTMLElement, key: string) => {
			target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
			await fixture.whenStable();
		};

		await press(element('video')!, 'ArrowRight');
		expect(text('h2')).toBe('demo.mp4');

		await press(element('header')!, 'ArrowRight');
		expect(text('h2')).toBe('nota.mp3');

		await press(element('header')!, 'ArrowRight');
		expect(text('h2')).toBe('nota.mp3');

		await press(element('header')!, 'ArrowLeft');
		expect(text('h2')).toBe('demo.mp4');
	});

	it('asks the server for the file before it gives its URL to the player', async () => {
		let answer!: (available: boolean) => void;
		roomFiles.isAvailable.and.returnValue(new Promise((resolve) => (answer = resolve)));
		data.fileId = 'id-demo.mp4';
		fixture = TestBed.createComponent(RoomFilePreviewDialogComponent);
		fixture.detectChanges();

		expect(roomFiles.fileUrl).not.toHaveBeenCalled();
		expect(element('video')).toBeNull();

		answer(true);
		await fixture.whenStable();

		expect(element('video')).not.toBeNull();
	});

	it('says a file deleted meanwhile is no longer available', async () => {
		roomFiles.isAvailable.and.resolveTo(false);

		await render('id-demo.mp4');

		expect(element('video')).toBeNull();
		expect(text('.viewer-problem p')).toBe('PANEL.CHAT.FILE_UNAVAILABLE');
	});

	it('says a file the player cannot get is no longer available', async () => {
		await render('id-demo.mp4');
		roomFiles.isAvailable.and.resolveTo(false);

		element('video')!.dispatchEvent(new Event('error'));
		await fixture.whenStable();

		expect(roomFiles.isAvailable).toHaveBeenCalledWith('room-1', 'id-demo.mp4');
		expect(text('.viewer-problem p')).toBe('PANEL.CHAT.FILE_UNAVAILABLE');
	});

	it('downloads the file on show and closes once it is deleted', async () => {
		(data.delete as jasmine.Spy).and.callFake((_entry, onDeleted: () => void) => onDeleted());
		await render('id-nota.mp3');

		await click('preview-download-btn');
		await click('preview-delete-btn');

		expect(data.download).toHaveBeenCalledOnceWith(data.entries[1]);
		expect(data.delete).toHaveBeenCalledOnceWith(data.entries[1], jasmine.any(Function));
		expect(dialogRef.close).toHaveBeenCalledTimes(1);
	});
});
