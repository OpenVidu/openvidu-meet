import { EmbeddedCommandErrorCode, EmbeddedCommandResult } from '@openvidu-meet/typings';

/**
 * Rejects a command `<openvidu-meet>` got before its bundle loaded or before its Meet started: warns in the
 * console and resolves with the `not_available` result.
 */
export const rejectCommand = (command: string): Promise<EmbeddedCommandResult<never>> => {
	const message = `${command} rejected: not available in the current meeting phase`;
	console.warn(`[OpenVidu Meet] ${message}`);

	return Promise.resolve({ success: false, error: { code: EmbeddedCommandErrorCode.NOT_AVAILABLE, message } });
};
