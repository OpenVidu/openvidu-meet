import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { MeetChatSaveTransport } from '@openvidu-meet/typings';
import { parseChatSaveTransport } from '../../src/environment.js';

describe('parseChatSaveTransport', () => {
	afterEach(() => {
		jest.restoreAllMocks();
	});

	it('is participant when the variable is not set', () => {
		const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

		expect(parseChatSaveTransport(undefined)).toBe(MeetChatSaveTransport.PARTICIPANT);
		expect(warn).not.toHaveBeenCalled();
	});

	it('is websocket when the variable says websocket', () => {
		const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

		expect(parseChatSaveTransport('websocket')).toBe(MeetChatSaveTransport.WEBSOCKET);
		expect(warn).not.toHaveBeenCalled();
	});

	it('is participant for an unknown value, with a warning that names the variable and the value', () => {
		const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

		expect(parseChatSaveTransport('redis')).toBe(MeetChatSaveTransport.PARTICIPANT);
		expect(warn).toHaveBeenCalledWith(expect.stringContaining('MEET_CHAT_SAVE_TRANSPORT'));
		expect(warn).toHaveBeenCalledWith(expect.stringContaining('redis'));
	});
});
