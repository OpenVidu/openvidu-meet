import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AiAssistantService } from '../../../shared/services/ai-assistant.service';
import { LoggerService } from '../../../shared/services/logger.service';
import { ParticipantService, RoomEvent, type Room, type TextStreamReader } from '../openvidu-components';
import { MeetingCaptionsService } from './meeting-captions.service';

class LoggerServiceStub {
	get() {
		return { d: () => {}, w: () => {}, e: () => {} };
	}
}

type TranscriptionHandler = (reader: TextStreamReader, sender: { identity: string }) => Promise<void>;

const ASSISTANT_ID = 'AD_1';
const BOB = { identity: 'bob', name: 'Bob', colorProfile: 'rgb(255, 0, 0)' };
const CARL = { identity: 'carl', name: 'Carl', colorProfile: 'rgb(0, 0, 255)' };
const PARTICIPANTS = [BOB, CARL];

describe('MeetingCaptionsService', () => {
	let service: MeetingCaptionsService;
	let aiAssistantService: jasmine.SpyObj<AiAssistantService>;
	let room: jasmine.SpyObj<Room>;
	let handler: TranscriptionHandler | undefined;

	const transcriptionStream = (
		text: string | Promise<string>,
		{ final = true, trackId = 'TR_bob', segmentId = undefined as string | undefined } = {}
	) =>
		({
			readAll: async () => text,
			info: {
				attributes: {
					'lk.transcription_final': String(final),
					'lk.transcribed_track_id': trackId,
					...(segmentId && { 'lk.segment_id': segmentId })
				}
			}
		}) as unknown as TextStreamReader;

	type TranscribeOptions = { final?: boolean; identity?: string; trackId?: string; segmentId?: string };

	const transcribe = (
		text: string,
		{ final = true, identity = BOB.identity, trackId, segmentId }: TranscribeOptions = {}
	) => handler!(transcriptionStream(text, { final, trackId: trackId ?? `TR_${identity}`, segmentId }), { identity });

	const texts = () => service.captions().map(({ segments }) => segments.map(({ text }) => text).join(' '));
	const speakers = () => service.captions().map(({ participantIdentity }) => participantIdentity);

	beforeEach(async () => {
		aiAssistantService = jasmine.createSpyObj<AiAssistantService>('AiAssistantService', [
			'createLiveCaptionsAssistant',
			'cancelAssistant'
		]);
		aiAssistantService.createLiveCaptionsAssistant.and.resolveTo({ id: ASSISTANT_ID, status: 'active' } as never);
		aiAssistantService.cancelAssistant.and.resolveTo();

		handler = undefined;
		room = jasmine.createSpyObj<Room>(
			'Room',
			['on', 'off', 'registerTextStreamHandler', 'unregisterTextStreamHandler'],
			{ localParticipant: { sid: 'PA_1' } as never }
		);
		room.registerTextStreamHandler.and.callFake((_topic, callback) => {
			handler = callback as TranscriptionHandler;
		});

		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				MeetingCaptionsService,
				{ provide: LoggerService, useClass: LoggerServiceStub },
				{ provide: AiAssistantService, useValue: aiAssistantService },
				{
					provide: ParticipantService,
					useValue: {
						getParticipantByIdentity: (identity: string) =>
							PARTICIPANTS.find((participant) => participant.identity === identity)
					}
				}
			]
		});

		service = TestBed.inject(MeetingCaptionsService);
		service.initialize(room);
	});

	afterEach(() => service.destroy());

	it('starts the room assistant before listening for transcriptions', async () => {
		await service.enable();

		expect(aiAssistantService.createLiveCaptionsAssistant).toHaveBeenCalledTimes(1);
		expect(room.registerTextStreamHandler).toHaveBeenCalledOnceWith('lk.transcription', jasmine.any(Function));
		expect(service.areCaptionsEnabledByUser()).toBeTrue();
	});

	describe('after the connection to the media server is restored', () => {
		const reconnected = async () => {
			const onReconnected = room.on.calls.allArgs().find(([event]) => event === RoomEvent.Reconnected)![1];
			await (onReconnected as () => Promise<void>)();
		};

		beforeEach(async () => {
			await service.enable();
			aiAssistantService.createLiveCaptionsAssistant.calls.reset();
		});

		it('asks for the assistant again after a full reconnection, which is a new session', async () => {
			(room.localParticipant as { sid: string }).sid = 'PA_2';
			aiAssistantService.createLiveCaptionsAssistant.and.resolveTo({ id: 'AD_2', status: 'active' } as never);

			await reconnected();

			expect(aiAssistantService.createLiveCaptionsAssistant).toHaveBeenCalledTimes(1);
			expect(service.areCaptionsEnabledByUser()).toBeTrue();

			await service.disable();
			expect(aiAssistantService.cancelAssistant).toHaveBeenCalledOnceWith('AD_2');
		});

		it('asks once for each new session', async () => {
			(room.localParticipant as { sid: string }).sid = 'PA_2';

			await reconnected();
			await reconnected();

			expect(aiAssistantService.createLiveCaptionsAssistant).toHaveBeenCalledTimes(1);
		});

		it('keeps the assistant after a resume, which keeps the session', async () => {
			await reconnected();

			expect(aiAssistantService.createLiveCaptionsAssistant).not.toHaveBeenCalled();
			expect(service.areCaptionsEnabledByUser()).toBeTrue();
		});

		it('asks for nothing while captions are off', async () => {
			await service.disable();
			(room.localParticipant as { sid: string }).sid = 'PA_2';

			await reconnected();

			expect(aiAssistantService.createLiveCaptionsAssistant).not.toHaveBeenCalled();
		});

		it('turns captions off when the server refuses the assistant again', async () => {
			(room.localParticipant as { sid: string }).sid = 'PA_2';
			aiAssistantService.createLiveCaptionsAssistant.and.rejectWith(new Error('500'));

			await reconnected();

			expect(service.areCaptionsEnabledByUser()).toBeFalse();
			expect(room.unregisterTextStreamHandler).toHaveBeenCalledOnceWith('lk.transcription');
		});

		it('cancels the assistant when the server refuses it again, so the new session receives nothing', async () => {
			(room.localParticipant as { sid: string }).sid = 'PA_2';
			aiAssistantService.createLiveCaptionsAssistant.and.rejectWith(new Error('500'));

			await reconnected();

			expect(aiAssistantService.cancelAssistant).toHaveBeenCalledOnceWith(ASSISTANT_ID);
		});

		it('cancels the assistant it just obtained when captions were turned off meanwhile', async () => {
			(room.localParticipant as { sid: string }).sid = 'PA_2';
			let assistantStarted!: (value: never) => void;
			aiAssistantService.createLiveCaptionsAssistant.and.returnValue(
				new Promise((resolve) => (assistantStarted = resolve))
			);

			const asking = reconnected();
			await service.disable();
			aiAssistantService.cancelAssistant.calls.reset();
			assistantStarted({ id: 'AD_2', status: 'active' } as never);
			await asking;

			expect(aiAssistantService.cancelAssistant).toHaveBeenCalledOnceWith('AD_2');
			expect(service.areCaptionsEnabledByUser()).toBeFalse();
		});

		it('stops listening to the room when destroyed', () => {
			const [, onReconnected] = room.on.calls.argsFor(0);

			service.destroy();

			expect(room.off).toHaveBeenCalledOnceWith(RoomEvent.Reconnected, onReconnected);
		});
	});

	it('stays off when the server refuses to start the assistant', async () => {
		aiAssistantService.createLiveCaptionsAssistant.and.rejectWith(new Error('403'));

		await service.enable();

		expect(service.areCaptionsEnabledByUser()).toBeFalse();
		expect(room.registerTextStreamHandler).not.toHaveBeenCalled();
	});

	it('turns off and drops every caption before the server stops the assistant', async () => {
		let stopAssistant!: () => void;
		aiAssistantService.cancelAssistant.and.returnValue(new Promise<void>((resolve) => (stopAssistant = resolve)));
		await service.enable();
		await transcribe('hello');

		const disabled = service.disable();

		expect(service.areCaptionsEnabledByUser()).toBeFalse();
		expect(service.captions()).toEqual([]);
		expect(room.unregisterTextStreamHandler).toHaveBeenCalledOnceWith('lk.transcription');

		stopAssistant();
		await disabled;
		expect(aiAssistantService.cancelAssistant).toHaveBeenCalledOnceWith(ASSISTANT_ID);
	});

	it('asks the server once more to stop the assistant when the first answer fails', async () => {
		aiAssistantService.cancelAssistant.and.returnValues(Promise.reject(new Error('500')), Promise.resolve());
		await service.enable();

		await service.disable();

		expect(aiAssistantService.cancelAssistant).toHaveBeenCalledTimes(2);
		expect(aiAssistantService.cancelAssistant.calls.allArgs()).toEqual([[ASSISTANT_ID], [ASSISTANT_ID]]);
	});

	it('stays off when the meeting is left while the assistant is starting', async () => {
		let assistantStarted!: (value: never) => void;
		aiAssistantService.createLiveCaptionsAssistant.and.returnValue(
			new Promise((resolve) => (assistantStarted = resolve))
		);

		const enabled = service.enable();
		service.destroy();
		assistantStarted({ id: ASSISTANT_ID, status: 'active' } as never);
		await enabled;

		expect(service.areCaptionsEnabledByUser()).toBeFalse();
		expect(room.registerTextStreamHandler).not.toHaveBeenCalled();
	});

	it('drops a transcription that finishes arriving after captions are turned off', async () => {
		await service.enable();
		let finishStream!: (text: string) => void;
		const arriving = handler!(transcriptionStream(new Promise<string>((resolve) => (finishStream = resolve))), {
			identity: BOB.identity
		});

		await service.disable();
		finishStream('too late');
		await arriving;

		expect(service.captions()).toEqual([]);
	});

	it('shows what a participant says with their name and colour', async () => {
		await service.enable();

		await transcribe('hello everyone');

		expect(service.captions()).toEqual([
			jasmine.objectContaining({
				participantIdentity: 'bob',
				participantName: 'Bob',
				participantColor: 'rgb(255, 0, 0)',
				segments: [jasmine.objectContaining({ text: 'hello everyone', isFinal: true })]
			})
		]);
	});

	it('updates a sentence being transcribed in place until its final text arrives', async () => {
		await service.enable();

		await transcribe('hel', { final: false, segmentId: 'SG_1' });
		const [interim] = service.captions()[0].segments;
		await transcribe('hello wor', { final: false, segmentId: 'SG_1' });
		await transcribe('hello world', { segmentId: 'SG_1' });

		expect(service.captions().length).toBe(1);
		expect(service.captions()[0].segments).toEqual([{ id: interim.id, text: 'hello world', isFinal: true }]);
	});

	it('puts the sentences a participant says in a row in one caption', async () => {
		await service.enable();

		await transcribe('First sentence.', { segmentId: 'SG_1' });
		await transcribe('Second sentence.', { segmentId: 'SG_2' });

		expect(speakers()).toEqual(['bob']);
		expect(texts()).toEqual(['First sentence. Second sentence.']);
	});

	it('starts a new sentence after a final text without a segment id', async () => {
		await service.enable();

		await transcribe('First sentence.');
		await transcribe('Second', { final: false });

		expect(service.captions()[0].segments.map(({ text }) => text)).toEqual(['First sentence.', 'Second']);
	});

	it('keeps a finished sentence apart from the next one being transcribed', async () => {
		await service.enable();

		await transcribe('first sen', { final: false, segmentId: 'SG_1' });
		await transcribe('second', { final: false, segmentId: 'SG_2' });
		await transcribe('first sentence', { segmentId: 'SG_1' });

		expect(service.captions()[0].segments.map(({ text }) => text)).toEqual(['first sentence', 'second']);
	});

	it('starts a caption with the name each time the speaker changes', async () => {
		await service.enable();

		await transcribe('Hi Carl.');
		await transcribe('Hi Bob.', { identity: CARL.identity });
		await transcribe('How are you?');

		expect(speakers()).toEqual(['bob', 'carl', 'bob']);
	});

	it('keeps two participants speaking at once in their own captions', async () => {
		await service.enable();

		await transcribe('I think', { final: false, segmentId: 'SG_B' });
		await transcribe('Sorry', { final: false, identity: CARL.identity, segmentId: 'SG_C' });
		await transcribe('I think that', { final: false, segmentId: 'SG_B' });

		expect(speakers()).toEqual(['bob', 'carl']);
		expect(texts()).toEqual(['I think that', 'Sorry']);
	});

	it('keeps the microphone and a shared tab of one participant in their own captions', async () => {
		await service.enable();

		await transcribe('from the microphone', { trackId: 'TR_mic' });
		await transcribe('from the shared tab', { trackId: 'TR_screen' });

		expect(speakers()).toEqual(['bob', 'bob']);
		expect(texts()).toEqual(['from the microphone', 'from the shared tab']);
	});

	it('keeps only the three most recent captions', async () => {
		await service.enable();

		for (const [text, identity] of [
			['one', BOB],
			['two', CARL],
			['three', BOB],
			['four', CARL]
		] as const) {
			await transcribe(text, { identity: identity.identity });
		}

		expect(texts()).toEqual(['two', 'three', 'four']);
	});

	it('keeps only the last ten sentences of a caption', async () => {
		await service.enable();

		for (let i = 1; i <= 12; i++) {
			await transcribe(`s${i}`, { segmentId: `SG_${i}` });
		}

		expect(service.captions()[0].segments.map(({ text }) => text)).toEqual([
			's3',
			's4',
			's5',
			's6',
			's7',
			's8',
			's9',
			's10',
			's11',
			's12'
		]);
	});

	it('shows a sentence still being transcribed again after newer captions pushed it out', async () => {
		await service.enable();

		await transcribe('still', { final: false, segmentId: 'SG_1' });
		await transcribe('one', { identity: CARL.identity });
		await transcribe('two');
		await transcribe('three', { identity: CARL.identity });
		await transcribe('still talking', { final: false, segmentId: 'SG_1' });

		expect(texts()).toEqual(['two', 'three', 'still talking']);
	});

	it('ignores blank transcriptions and speakers the meeting does not know', async () => {
		await service.enable();

		await transcribe('   ');
		await transcribe('who is this', { identity: 'ghost' });

		expect(service.captions()).toEqual([]);
	});

	describe('lifetime', () => {
		beforeEach(() => jasmine.clock().install());
		afterEach(() => jasmine.clock().uninstall());

		it('clears every caption 5 seconds after the last text arrived', async () => {
			await service.enable();
			await transcribe('Hi Carl.');
			await transcribe('still', { final: false, identity: CARL.identity });

			jasmine.clock().tick(4999);
			expect(texts()).toEqual(['Hi Carl.', 'still']);

			jasmine.clock().tick(1);
			expect(service.captions()).toEqual([]);
		});

		it('keeps the captions while text keeps arriving less than 5 seconds apart', async () => {
			await service.enable();
			await transcribe('one', { segmentId: 'SG_1' });

			jasmine.clock().tick(4000);
			await transcribe('two', { segmentId: 'SG_2' });
			jasmine.clock().tick(4000);
			expect(texts()).toEqual(['one two']);

			jasmine.clock().tick(1000);
			expect(service.captions()).toEqual([]);
		});

		it('does not let an ignored transcription keep the captions on screen', async () => {
			await service.enable();
			await transcribe('one');

			jasmine.clock().tick(4000);
			await transcribe('   ');
			jasmine.clock().tick(1000);

			expect(service.captions()).toEqual([]);
		});
	});
});
