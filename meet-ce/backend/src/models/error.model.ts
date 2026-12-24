import type {
	MeetRoomDeletionErrorCode,
	MeetRoomMemberRole,
	MeetWaitingParticipantStatus
} from '@openvidu-meet/typings';
import { MeetBroadcastErrorCode, MeetWaitingParticipantErrorCode } from '@openvidu-meet/typings';
import { DocumentNotFoundError } from './database.model.js';

type StatusError = 400 | 401 | 402 | 403 | 404 | 409 | 411 | 413 | 415 | 416 | 422 | 500 | 503;
/** Data a refusal carries in its body next to `error` and `message`, for a client to act on. */
export interface OpenViduMeetErrorFields {
	status?: MeetWaitingParticipantStatus;
	participantIdentity?: string;
}

export class OpenViduMeetError extends Error {
	name: string;
	statusCode: StatusError;

	constructor(
		error: string,
		message: string,
		statusCode: StatusError,
		readonly fields: OpenViduMeetErrorFields = {}
	) {
		super(message);
		this.name = error;
		this.statusCode = statusCode;
	}
}

// General errors

export const errorMalformedBody = (): OpenViduMeetError => {
	return new OpenViduMeetError('Bad Request', 'Malformed body', 400);
};

export const errorMalformedPath = (): OpenViduMeetError => {
	return new OpenViduMeetError('Bad Request', 'Malformed path', 400);
};

export const errorPayloadTooLarge = (limitBytes: number): OpenViduMeetError => {
	return new OpenViduMeetError('Payload Too Large', `Request body exceeds the limit of ${limitBytes} bytes`, 413);
};

export const errorInvalidPaginationToken = (): OpenViduMeetError => {
	return new OpenViduMeetError('Bad Request', 'Invalid pagination token', 400);
};

export const internalError = (operationDescription: string): OpenViduMeetError => {
	return new OpenViduMeetError('Internal Server Error', `Unexpected error while ${operationDescription}`, 500);
};

export const errorResourceNotFound = (): OpenViduMeetError => {
	return new OpenViduMeetError('Not Found', 'The requested resource no longer exists', 404);
};

/**
 * Gives any error thrown while serving a request its HTTP meaning. A resource that vanished between
 * its existence check and the write (a lost race against a concurrent deletion) is a 404, not a
 * failure of the service; anything the code did not raise on purpose stays a masked 500.
 */
export const toMeetError = (error: unknown, operationDescription: string): OpenViduMeetError => {
	if (error instanceof OpenViduMeetError) {
		return error;
	}

	if (error instanceof DocumentNotFoundError) {
		return errorResourceNotFound();
	}

	return internalError(operationDescription);
};

export const errorLivekitNotAvailable = (): OpenViduMeetError => {
	return new OpenViduMeetError('LiveKit Error', 'LiveKit is not available', 503);
};

export const errorEgressNotAvailable = (): OpenViduMeetError => {
	return new OpenViduMeetError('LiveKit Error', 'No egress service is available', 503);
};

export const errorEgressOptionsRefused = (): OpenViduMeetError => {
	return new OpenViduMeetError('LiveKit Error', 'The media server refused the egress options as invalid', 422);
};

export const errorEgressWithoutStreamIds = (): OpenViduMeetError => {
	return new OpenViduMeetError(
		'LiveKit Error',
		'The egress service does not report stream ids, which broadcasts need',
		500
	);
};

export const errorS3NotAvailable = (error: unknown): OpenViduMeetError => {
	return new OpenViduMeetError('S3 Error', `S3 is not available ${String(error)}`, 503);
};

export const errorAzureNotAvailable = (error: unknown): OpenViduMeetError => {
	return new OpenViduMeetError('ABS Error', `Azure Blob Storage is not available ${String(error)}`, 503);
};

// Auth errors

export const errorInvalidCredentials = (): OpenViduMeetError => {
	return new OpenViduMeetError('Login Error', 'Invalid user ID or password', 404);
};

export const errorInvalidPassword = (): OpenViduMeetError => {
	return new OpenViduMeetError('Change Password Error', 'Invalid current password', 400);
};

export const errorUnauthorized = (): OpenViduMeetError => {
	return new OpenViduMeetError('Authentication Error', 'Unauthorized', 401);
};

export const errorInvalidToken = (): OpenViduMeetError => {
	return new OpenViduMeetError('Authentication Error', 'Invalid token', 401);
};

export const errorInvalidTokenSubject = (): OpenViduMeetError => {
	return new OpenViduMeetError('Authorization Error', 'Invalid token subject', 403);
};

export const errorRefreshTokenNotPresent = (): OpenViduMeetError => {
	return new OpenViduMeetError('Refresh Token Error', 'No refresh token provided', 400);
};

export const errorInvalidRefreshToken = (): OpenViduMeetError => {
	return new OpenViduMeetError('Refresh Token Error', 'Invalid refresh token', 400);
};

export const errorInsufficientPermissions = (): OpenViduMeetError => {
	return new OpenViduMeetError('Authorization Error', 'Insufficient permissions to access this resource', 403);
};

export const errorPasswordChangeRequired = (): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Authorization Error',
		'Password change required. Please change your password before accessing other resources.',
		403
	);
};

export const errorInvalidApiKey = (): OpenViduMeetError => {
	return new OpenViduMeetError('Authentication Error', 'Invalid API key', 401);
};

export const errorInvalidApiKeySubject = (): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Authorization Error',
		'Invalid API key subject. The user associated with the API key does not exist',
		403
	);
};

export const errorApiKeyChangeInProgress = (): OpenViduMeetError => {
	return new OpenViduMeetError('API Key Error', 'Another API key change is in progress, please retry', 409);
};

export const errorApiKeyNotConfigured = (): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Authentication Error',
		'There are no API keys configured yet. Please, create one to access the API',
		401
	);
};

// Recording errors

export const errorRecordingDisabled = (roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError('Recording Error', `Recording is disabled for room '${roomId}'`, 403);
};

export const errorManualRecordingNotAllowed = (roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Recording Error',
		`Room '${roomId}' starts its recording automatically, so it cannot be started on-demand`,
		403
	);
};

export const errorRecordingNotFound = (recordingId: string): OpenViduMeetError => {
	return new OpenViduMeetError('Recording Error', `Recording '${recordingId}' not found`, 404);
};

export const errorRecordingNotStopped = (recordingId: string): OpenViduMeetError => {
	return new OpenViduMeetError('Recording Error', `Recording '${recordingId}' is not stopped yet`, 409);
};

export const errorRecordingAlreadyStopped = (recordingId: string): OpenViduMeetError => {
	return new OpenViduMeetError('Recording Error', `Recording '${recordingId}' is already stopped`, 409);
};

export const errorRecordingStopInProgress = (recordingId: string): OpenViduMeetError => {
	return new OpenViduMeetError('Recording Error', `Recording '${recordingId}' is already being stopped`, 409);
};

export const errorRecordingAlreadyStarted = (roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError('Recording Error', `Room '${roomId}' is already being recorded`, 409);
};

export const errorRecordingAutoStartDisabled = (roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Recording Error',
		`Recording auto-start in room '${roomId}' is disabled by a deliberate stop during this meeting`,
		409
	);
};

export const errorRecordingNotStreamable = (recordingId: string): OpenViduMeetError => {
	return new OpenViduMeetError('Recording Error', `Recording '${recordingId}' is not streamable`, 409);
};

export const errorRecordingRangeNotSatisfiable = (recordingId: string, fileSize: number): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Recording Error',
		`Recording '${recordingId}' range not satisfiable. File size: ${fileSize}`,
		416
	);
};

export const errorRoomHasNoParticipants = (roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError('Recording Error', `Room '${roomId}' has no participants`, 409);
};

export const errorInvalidRecordingSecret = (recordingId: string): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Recording Error',
		`Provided secret is not recognized for recording '${recordingId}'`,
		400
	);
};

export const errorRecordingsZipEmpty = (): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Recording Error',
		'None of the provided recordings are available for ZIP download',
		400
	);
};

// Broadcast errors

export const errorBroadcastDisabled = (roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError('Broadcast Error', `Live broadcast is disabled for room '${roomId}'`, 403);
};

export const errorBroadcastNotFound = (broadcastId: string): OpenViduMeetError => {
	return new OpenViduMeetError('Broadcast Error', `Broadcast '${broadcastId}' not found`, 404);
};

export const errorBroadcastAlreadyStarted = (roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError(
		MeetBroadcastErrorCode.ALREADY_BROADCASTING,
		`Room '${roomId}' is already being broadcast to every one of its destinations`,
		409
	);
};

export const errorBroadcastStopInProgress = (broadcastId: string): OpenViduMeetError => {
	return new OpenViduMeetError(
		MeetBroadcastErrorCode.BROADCAST_ENDING,
		`Broadcast '${broadcastId}' is already being stopped`,
		409
	);
};

export const errorBroadcastUpdateInProgress = (roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError(
		MeetBroadcastErrorCode.BROADCAST_BUSY,
		`The broadcast of room '${roomId}' stayed busy with another change`,
		409
	);
};

export const errorBroadcastRoomHasNoParticipants = (roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError(
		MeetBroadcastErrorCode.NO_PARTICIPANTS,
		`Room '${roomId}' has no participants to broadcast`,
		409
	);
};

export const errorBroadcastUnknownDestination = (destinationId: string): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Broadcast Error',
		`Destination '${destinationId}' is not one of the room's destinations`,
		422
	);
};

export const errorBroadcastRedactedDestinationUrl = (): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Broadcast Error',
		'A changed or new destination needs its full URL, stream key included; a redacted URL only keeps a saved destination URL exactly as it was served',
		422
	);
};

export const errorBroadcastDuplicateDestination = (redactedUrl: string): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Broadcast Error',
		`Duplicate destination: '${redactedUrl}' has the stream key of another destination`,
		422
	);
};

export const errorBroadcastDestinationNotAllowed = (redactedUrl: string): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Broadcast Error',
		`Destination '${redactedUrl}' is not allowed: its host is a loopback, link-local, unspecified, multicast or broadcast address`,
		422
	);
};

export const errorBroadcastDestinationInUse = (redactedUrl: string): OpenViduMeetError => {
	return new OpenViduMeetError(
		MeetBroadcastErrorCode.DESTINATION_IN_USE,
		`A destination with the stream key of '${redactedUrl}' is already being broadcast`,
		409
	);
};

export const errorBroadcastEnabledWithoutDestinations = (): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Broadcast Error',
		'At least one destination is required while broadcast is enabled',
		422
	);
};

// User errors

export const errorUserNotFound = (userId: string): OpenViduMeetError => {
	return new OpenViduMeetError('User Error', `User '${userId}' not found`, 404);
};

export const errorUserAlreadyExists = (userId: string): OpenViduMeetError => {
	return new OpenViduMeetError('User Error', `User '${userId}' already exists`, 409);
};

export const errorCannotResetRootAdminPassword = (): OpenViduMeetError => {
	return new OpenViduMeetError(
		'User Error',
		'Cannot reset password for the root admin user. The root admin must change their own password.',
		403
	);
};

export const errorCannotResetOwnPassword = (): OpenViduMeetError => {
	return new OpenViduMeetError(
		'User Error',
		'Cannot reset your own password. Please use the change-password endpoint to change your password.',
		403
	);
};

export const errorCannotDeleteRootAdmin = (): OpenViduMeetError => {
	return new OpenViduMeetError(
		'User Error',
		'Cannot delete the root admin user. This account is required for system administration.',
		403
	);
};

export const errorCannotDeleteOwnAccount = (): OpenViduMeetError => {
	return new OpenViduMeetError(
		'User Error',
		'Cannot delete your own account. Please have another administrator delete your account if needed.',
		403
	);
};

export const errorCannotChangeRootAdminRole = (): OpenViduMeetError => {
	return new OpenViduMeetError(
		'User Error',
		'Cannot change the role of the root admin user. This account must retain administrative privileges.',
		403
	);
};

export const errorCannotChangeOwnRole = (): OpenViduMeetError => {
	return new OpenViduMeetError(
		'User Error',
		'Cannot change your own role. Please have another administrator change your role if needed.',
		403
	);
};

// Room errors

export const errorRoomNotFound = (roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError('Room Error', `Room '${roomId}' does not exist`, 404);
};

export const errorRoomClosed = (roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError('Room Error', `Room '${roomId}' is closed and cannot be joined`, 409);
};

export const errorMeetingFull = (roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError('Room Error', `Room '${roomId}' has reached its maximum number of participants`, 409);
};

export const errorRoomActiveMeeting = (roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError('Room Error', `Room '${roomId}' has an active meeting`, 409);
};

export const errorRoomDeletionScheduled = (roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Room Error',
		`Room '${roomId}' is scheduled for deletion when its active meeting ends`,
		409
	);
};

/**
 * A recording auto-start threshold that the room's participant limit can never reach: storing it
 * would configure a recording that is guaranteed never to start.
 */
export const errorUnreachableRecordingAutoStart = (
	mode: string,
	maxParticipants: number,
	minParticipants: number
): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Room Error',
		`Recording auto-start '${mode}' can never trigger in a room whose 'maxParticipants' is ${maxParticipants}: it requires the room to admit at least ${minParticipants} participants`,
		422
	);
};

// Meeting errors

export const errorNoActiveMeeting = (roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError('Meeting Error', `Room '${roomId}' has no active meeting`, 404);
};

export const errorInvalidRoomSecret = (roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError('Room Error', `Provided secret is not recognized for room '${roomId}'`, 400);
};

export const errorAnonymousAccessDisabled = (
	roomId: string,
	role: MeetRoomMemberRole | 'recording'
): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Room Error',
		`Anonymous access in room '${roomId}' is disabled for ${role === 'recording' ? 'recordings' : `role '${role}'`}`,
		403
	);
};

export const errorDeletingRoom = (errorCode: MeetRoomDeletionErrorCode, message: string): OpenViduMeetError => {
	return new OpenViduMeetError(errorCode, message, 409);
};

// Room member errors

export const errorRoomMemberNotFound = (roomId: string, memberId: string): OpenViduMeetError => {
	return new OpenViduMeetError('Room Member Error', `Room member '${memberId}' not found in room '${roomId}'`, 404);
};

export const errorRoomMemberAlreadyExists = (roomId: string, userId: string): OpenViduMeetError => {
	return new OpenViduMeetError('Room Member Error', `User '${userId}' is already a member of room '${roomId}'`, 409);
};

export const errorRoomMemberNotIdentifiedGuest = (roomId: string, memberId: string): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Room Member Error',
		`Room member '${memberId}' of room '${roomId}' is not an identified guest and has no personal link to regenerate`,
		409
	);
};

export const errorRoomMemberCannotBeOwnerOrAdmin = (roomId: string, userId: string): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Room Member Error',
		`User '${userId}' cannot be added as a member of room '${roomId}' because they are the room owner or an admin`,
		409
	);
};

export const errorParticipantNameRequiredForMeetingJoin = (): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Room Member Error',
		'participantName is required when joining a meeting and it cannot be inferred from member/user context',
		400
	);
};

export const errorParticipantNotFound = (participantIdentity: string, roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Participant Error',
		`Participant '${participantIdentity}' not found in room '${roomId}'`,
		404
	);
};

export const errorParticipantNotRoomMember = (participantIdentity: string, roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Participant Error',
		`Participant '${participantIdentity}' in room '${roomId}' cannot be moderated because they did not join through OpenVidu Meet`,
		409
	);
};

export const errorParticipantUpdateInProgress = (participantIdentity: string, roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Participant Error',
		`Participant '${participantIdentity}' in room '${roomId}' is already being updated`,
		409
	);
};

export const errorParticipantCannotBePromotedToModerator = (
	participantIdentity: string,
	roomId: string
): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Participant Error',
		`Participant '${participantIdentity}' in room '${roomId}' cannot be promoted to moderator because they are not eligible for promotion`,
		409
	);
};

export const errorParticipantCannotBeDemotedFromModerator = (
	participantIdentity: string,
	roomId: string
): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Participant Error',
		`Participant '${participantIdentity}' in room '${roomId}' cannot be demoted because they are not a promoted moderator`,
		409
	);
};

export const errorParticipantCannotBeMuted = (participantIdentity: string, roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Participant Error',
		`Participant '${participantIdentity}' in room '${roomId}' cannot be muted because they are a moderator`,
		409
	);
};

export const errorHandNotOwn = (participantIdentity: string, roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Participant Error',
		`Participant '${participantIdentity}' in room '${roomId}' cannot have their hand raised by someone else`,
		409
	);
};

export const errorHandUpdateInProgress = (participantIdentity: string, roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Participant Error',
		`The hand of participant '${participantIdentity}' in room '${roomId}' is already being changed, please retry`,
		409
	);
};

export const errorHandDisabled = (roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError('Hand Error', `Raising hands is disabled for room '${roomId}'`, 403);
};

export const errorReactionsDisabled = (roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError('Reaction Error', `Reactions are disabled for room '${roomId}'`, 403);
};

export const errorChatReaderNotInMeeting = (participantIdentity: string, roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Chat Error',
		`Participant '${participantIdentity}' is not in the meeting of room '${roomId}'`,
		403
	);
};

export const errorChatDisabled = (roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError('Chat Error', `Chat is disabled for room '${roomId}'`, 409);
};

export const errorChatMessageNotFound = (roomId: string, messageId: string): OpenViduMeetError => {
	return new OpenViduMeetError('Chat Error', `Chat message '${messageId}' of room '${roomId}' is not stored`, 404);
};

export const errorReactionSenderNotInMeeting = (participantIdentity: string, roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Reaction Error',
		`Participant '${participantIdentity}' is not in the meeting of room '${roomId}'`,
		403
	);
};

// File errors

export const errorFilesNotShared = (roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError(
		'File Error',
		`The meeting of room '${roomId}' does not let participants share files`,
		403
	);
};

export const errorFileLengthRequired = (): OpenViduMeetError => {
	return new OpenViduMeetError('File Error', 'The upload must carry a Content-Length header', 411);
};

export const errorFileTooLarge = (maxSizeBytes: number): OpenViduMeetError => {
	return new OpenViduMeetError('File Error', `The file exceeds the limit of ${maxSizeBytes} bytes`, 413);
};

export const errorFileTypeNotAllowed = (name: string): OpenViduMeetError => {
	return new OpenViduMeetError('File Error', `The type of file '${name}' is not allowed`, 415);
};

export const errorFileContentTypeNotSupported = (): OpenViduMeetError => {
	return new OpenViduMeetError('File Error', 'The content type of an upload must be application/octet-stream', 415);
};

export const errorFileEmpty = (name: string): OpenViduMeetError => {
	return new OpenViduMeetError('File Error', `The file '${name}' is empty`, 415);
};

export const errorFileContentMismatch = (name: string): OpenViduMeetError => {
	return new OpenViduMeetError('File Error', `The content of file '${name}' does not match its type`, 415);
};

export const errorTooManyUnsentFiles = (maxFiles: number): OpenViduMeetError => {
	return new OpenViduMeetError(
		'File Error',
		`A participant can have up to ${maxFiles} files uploaded and not sent`,
		409
	);
};

export const errorFilesNotSendable = (): OpenViduMeetError => {
	return new OpenViduMeetError(
		'File Error',
		'Some of the files are not uploaded, were sent already or do not belong to the sender',
		409
	);
};

export const errorFilePreviewNotAccepted = (fileId: string): OpenViduMeetError => {
	return new OpenViduMeetError(
		'File Error',
		`File '${fileId}' takes no preview: it is not uploaded or was sent already`,
		409
	);
};

export const errorFilePreviewInvalid = (): OpenViduMeetError => {
	return new OpenViduMeetError(
		'File Error',
		'A preview must be a PNG, JPEG or WebP image of at most 640 pixels a side, of a file that is an image or a PDF',
		415
	);
};

export const errorFileRangeNotSatisfiable = (fileId: string, fileSize: number): OpenViduMeetError => {
	return new OpenViduMeetError('File Error', `File '${fileId}' range not satisfiable. File size: ${fileSize}`, 416);
};

export const errorFileNotFound = (fileId: string): OpenViduMeetError => {
	return new OpenViduMeetError('File Error', `File '${fileId}' does not exist`, 404);
};

export const errorFilesZipEmpty = (): OpenViduMeetError => {
	return new OpenViduMeetError('File Error', 'None of the provided files are available for ZIP download', 400);
};

export const errorFileUnavailable = (error: unknown): OpenViduMeetError => {
	return new OpenViduMeetError('File Error', `The files are not available ${String(error)}`, 503);
};

export const errorFileDeletionNotAllowed = (): OpenViduMeetError => {
	return new OpenViduMeetError('File Error', 'The files of a stored message are deleted with the message', 403);
};

// Waiting participant errors

export const errorParticipantNotWaiting = (participantIdentity: string, roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError(
		MeetWaitingParticipantErrorCode.PARTICIPANT_NOT_WAITING,
		`Participant '${participantIdentity}' is not waiting in room '${roomId}'`,
		404,
		{ participantIdentity }
	);
};

export const errorNotEnoughPlaces = (roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError(
		MeetWaitingParticipantErrorCode.NOT_ENOUGH_PLACES,
		`The meeting of room '${roomId}' has fewer free places than participants to admit`,
		409
	);
};

export const errorWaitingListFull = (roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError(
		MeetWaitingParticipantErrorCode.WAITING_LIST_FULL,
		`Room '${roomId}' already has as many waiting participants as it can hold`,
		409
	);
};

/** The wait of a ticket is over, or unknown; `status` tells how it ended when it is known. */
export const errorWaitEnded = (status?: MeetWaitingParticipantStatus): OpenViduMeetError => {
	return new OpenViduMeetError(
		MeetWaitingParticipantErrorCode.WAIT_ENDED,
		'The wait has ended',
		409,
		status && { status }
	);
};

// AI Assistant errors

export const errorAiAssistantAlreadyStarting = (roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError('AI Assistant Error', `AI assistant for room '${roomId}' is already starting`, 409);
};

export const errorAiAssistantCannotBeStopped = (roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError('AI Assistant Error', `AI assistant cannot be stopped for room '${roomId}'`, 409);
};

export const errorCaptionsDisabledInDeployment = (): OpenViduMeetError => {
	return new OpenViduMeetError('AI Assistant Error', 'Live captions are disabled for this deployment', 403);
};

export const errorCaptionsDisabled = (roomId: string): OpenViduMeetError => {
	return new OpenViduMeetError('AI Assistant Error', `Live captions are disabled for room '${roomId}'`, 403);
};

// Webhook errors

export const errorInvalidWebhookUrl = (url: string, reason: string): OpenViduMeetError => {
	return new OpenViduMeetError('Webhook Error', `Webhook URL '${url}' is invalid: ${reason}`, 400);
};

export const errorApiKeyNotConfiguredForWebhooks = (): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Webhook Error',
		'There are no API keys configured yet. Please, create one to use webhooks.',
		400
	);
};

export const errorWebhookNotFound = (webhookId: string): OpenViduMeetError => {
	return new OpenViduMeetError('Webhook Error', `Webhook '${webhookId}' does not exist`, 404);
};

export const errorMaxWebhooksReached = (max: number): OpenViduMeetError => {
	return new OpenViduMeetError(
		'Webhook Error',
		`The maximum number of registered webhooks (${max}) has been reached`,
		409
	);
};

export const errorWebhookCreationInProgress = (): OpenViduMeetError => {
	return new OpenViduMeetError('Webhook Error', 'Another webhook registration is in progress, please retry', 409);
};
