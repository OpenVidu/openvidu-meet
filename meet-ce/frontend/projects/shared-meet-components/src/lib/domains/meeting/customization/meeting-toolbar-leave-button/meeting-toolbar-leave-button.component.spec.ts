import { provideZonelessChangeDetection, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { LoggerService } from '../../../../shared/services/logger.service';
import { ChatService, MeetingLiveKitService } from '../../openvidu-components';
import { MeetingContextService } from '../../services/meeting-context.service';
import { MeetingModerationService } from '../../services/meeting-moderation.service';
import { MeetingToolbarLeaveButtonComponent } from './meeting-toolbar-leave-button.component';

describe('MeetingToolbarLeaveButtonComponent', () => {
	let component: MeetingToolbarLeaveButtonComponent;
	let confirmed: () => void;
	let settle: jasmine.Spy;
	let disconnect: jasmine.Spy;
	let endMeeting: jasmine.Spy;

	beforeEach(() => {
		settle = jasmine.createSpy('settle').and.callFake(() => new Promise<void>((resolve) => (confirmed = resolve)));
		disconnect = jasmine.createSpy('disconnect').and.resolveTo();
		endMeeting = jasmine.createSpy('endMeeting').and.resolveTo();

		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{ provide: ChatService, useValue: { settle } },
				{ provide: MeetingLiveKitService, useValue: { disconnect } },
				{ provide: MeetingModerationService, useValue: { endMeeting } },
				{
					provide: MeetingContextService,
					useValue: {
						meetingUI: signal({ showEndMeeting: true }),
						isMobile: signal(false),
						roomId: () => 'room'
					}
				},
				{ provide: LoggerService, useValue: { get: () => ({ e: () => {} }) } }
			]
		});
		component = TestBed.createComponent(MeetingToolbarLeaveButtonComponent).componentInstance;
	});

	it('leaves once the messages being saved are confirmed, or after 5 seconds', async () => {
		const leaving = component.onLeaveMeetingClick();

		await Promise.resolve();

		expect(settle).toHaveBeenCalledOnceWith(5_000);
		expect(disconnect).not.toHaveBeenCalled();

		confirmed();
		await leaving;

		expect(disconnect).toHaveBeenCalledTimes(1);
	});

	it('ends the meeting once the messages being saved are confirmed, or after 5 seconds', async () => {
		const ending = component.onEndMeetingClick();

		await Promise.resolve();

		expect(settle).toHaveBeenCalledOnceWith(5_000);
		expect(endMeeting).not.toHaveBeenCalled();

		confirmed();
		await ending;

		expect(endMeeting).toHaveBeenCalledOnceWith('room');
	});
});
