import { Clipboard } from '@angular/cdk/clipboard';
import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute } from '@angular/router';
import { MeetRecordingInfo, MeetRecordingStatus, MeetUserRole } from '@openvidu-meet/typings';
import { DialogService } from '../../../../shared/services/dialog.service';
import { TranslateService } from '../../../../shared/services/i18n/translate.service';
import { LoggerService } from '../../../../shared/services/logger.service';
import { NavigationService } from '../../../../shared/services/navigation.service';
import { NotificationService } from '../../../../shared/services/notification.service';
import { AuthService } from '../../../auth/services/auth.service';
import { LayoutOption, RECORDING_LAYOUT_OPTIONS } from '../../../rooms/models/layout-option.model';
import { RoomMemberService } from '../../../room-members/services/room-member.service';
import { RECORDING_PLAYER } from '../../models/recording-player.model';
import { RecordingService } from '../../services/recording.service';
import { RecordingDetailComponent } from './recording-detail.component';

describe('RecordingDetailComponent (layout)', () => {
	let fixture: ComponentFixture<RecordingDetailComponent>;

	const extra: LayoutOption = {
		value: 'extra',
		titleKey: 'EXTRA.TITLE',
		descriptionKey: 'EXTRA.DESC',
		image: { light: 'l', dark: 'd' }
	};

	const render = async (layout: string) => {
		const recording = {
			recordingId: 'rec-1',
			roomId: 'room',
			roomName: 'Room',
			status: MeetRecordingStatus.COMPLETE,
			layout
		} as MeetRecordingInfo;

		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{ provide: RECORDING_LAYOUT_OPTIONS, useValue: [extra] },
				{ provide: RECORDING_PLAYER, useValue: () => new Promise(() => {}) },
				{ provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => 'rec-1' } } } },
				{ provide: AuthService, useValue: { getUserRole: async () => MeetUserRole.ADMIN } },
				{ provide: RecordingService, useValue: { getRecording: async () => recording } },
				{ provide: RoomMemberService, useValue: {} },
				{ provide: NotificationService, useValue: {} },
				{ provide: DialogService, useValue: {} },
				{ provide: NavigationService, useValue: { navigateTo: async () => {} } },
				{ provide: Clipboard, useValue: {} },
				{ provide: LoggerService, useValue: { get: () => ({ e: () => {} }) } },
				{
					provide: TranslateService,
					useValue: { translationsLoaded: () => true, translate: (key: string) => `[${key}]` }
				}
			]
		});
		fixture = TestBed.createComponent(RecordingDetailComponent);
		await fixture.whenStable();
		fixture.detectChanges();
		await fixture.whenStable();
	};

	const layoutValue = (): string => {
		const row = Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('.info-row')).find((element) =>
			element.textContent!.includes('RECORDINGS.DETAIL.LAYOUT')
		)!;
		return row.querySelector('.info-value')!.textContent!.trim();
	};

	it('shows the title of a default layout instead of its value', async () => {
		await render('grid');

		expect(layoutValue()).toBe('[ROOMS.WIZARD.RECORDING_LAYOUT.GRID_TITLE]');
	});

	it('shows the title of a further recording layout', async () => {
		await render('extra');

		expect(layoutValue()).toBe('[EXTRA.TITLE]');
	});

	it('shows the raw value of a layout nobody knows', async () => {
		await render('another');

		expect(layoutValue()).toBe('another');
	});
});
