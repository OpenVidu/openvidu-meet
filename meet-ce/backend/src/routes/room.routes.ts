import { MeetUserRole } from '@openvidu-meet/typings';
import bodyParser from 'body-parser';
import { Router } from 'express';
import * as fileCtrl from '../controllers/file.controller.js';
import * as meetingCtrl from '../controllers/meeting.controller.js';
import * as roomMemberCtrl from '../controllers/room-member.controller.js';
import * as roomCtrl from '../controllers/room.controller.js';
import {
	accessTokenValidator,
	apiKeyValidator,
	roomMemberTokenValidator,
	withAuth
} from '../middlewares/auth.middleware.js';
import {
	validateBulkDeleteRoomMembersReq,
	validateCreateRoomMemberReq,
	validateCreateRoomMemberTokenReq,
	validateGetRoomMemberReq,
	validateGetRoomMembersReq,
	validateUpdateRoomMemberReq
} from '../middlewares/request-validators/room-member-validator.middleware.js';
import {
	validateBulkDeleteRoomsReq,
	validateCreateRoomReq,
	validateDeleteRoomReq,
	validateGetRoomReq,
	validateGetRoomsReq,
	validateUpdateRoomAccessReq,
	validateUpdateRoomConfigReq,
	validateUpdateRoomRolesReq,
	validateUpdateRoomStatusReq,
	withValidRoomId
} from '../middlewares/request-validators/room-validator.middleware.js';
import { apiLimiter, tokenIssuanceLimiter } from '../middlewares/rate-limit.middleware.js';
import {
	authorizeRoomMemberAccess,
	authorizeRoomMemberTokenGeneration,
	setupRoomMemberTokenAuthentication
} from '../middlewares/room-member.middleware.js';
import {
	applyRoomListAccessFilters,
	authorizeChatFileDownload,
	authorizeRoomAccess,
	authorizeRoomManagement,
	validateBulkDeleteRoomManagement
} from '../middlewares/room.middleware.js';
import {
	validateChatFileIdsReq,
	validateChatMessageId,
	validateListRoomChatFilesReq,
	validateListRoomChatMessagesReq
} from '../middlewares/request-validators/meeting-validator.middleware.js';

export const roomRouter: Router = Router();
roomRouter.use(bodyParser.urlencoded({ extended: true }));
roomRouter.use(bodyParser.json());
roomRouter.use(apiLimiter);

// Room Routes
roomRouter.post(
	'/',
	withAuth(apiKeyValidator, accessTokenValidator(MeetUserRole.ADMIN, MeetUserRole.ROOM_MANAGER)),
	validateCreateRoomReq,
	roomCtrl.createRoom
);
roomRouter.get(
	'/',
	withAuth(
		apiKeyValidator,
		accessTokenValidator(MeetUserRole.ADMIN, MeetUserRole.ROOM_MANAGER, MeetUserRole.ROOM_MEMBER)
	),
	validateGetRoomsReq,
	applyRoomListAccessFilters,
	roomCtrl.getRooms
);
roomRouter.delete(
	'/',
	withAuth(apiKeyValidator, accessTokenValidator(MeetUserRole.ADMIN, MeetUserRole.ROOM_MANAGER)),
	validateBulkDeleteRoomsReq,
	validateBulkDeleteRoomManagement,
	roomCtrl.bulkDeleteRooms
);

roomRouter.get(
	'/:roomId',
	withAuth(
		apiKeyValidator,
		roomMemberTokenValidator,
		accessTokenValidator(MeetUserRole.ADMIN, MeetUserRole.ROOM_MANAGER, MeetUserRole.ROOM_MEMBER)
	),
	withValidRoomId,
	validateGetRoomReq,
	authorizeRoomAccess,
	roomCtrl.getRoom
);
roomRouter.delete(
	'/:roomId',
	withAuth(apiKeyValidator, accessTokenValidator(MeetUserRole.ADMIN, MeetUserRole.ROOM_MANAGER)),
	validateDeleteRoomReq,
	authorizeRoomManagement,
	roomCtrl.deleteRoom
);

roomRouter.get(
	'/:roomId/config',
	withAuth(
		apiKeyValidator,
		roomMemberTokenValidator,
		accessTokenValidator(MeetUserRole.ADMIN, MeetUserRole.ROOM_MANAGER, MeetUserRole.ROOM_MEMBER)
	),
	withValidRoomId,
	authorizeRoomAccess,
	roomCtrl.getRoomConfig
);
roomRouter.put(
	'/:roomId/config',
	withAuth(apiKeyValidator, accessTokenValidator(MeetUserRole.ADMIN, MeetUserRole.ROOM_MANAGER)),
	withValidRoomId,
	validateUpdateRoomConfigReq,
	authorizeRoomManagement,
	roomCtrl.updateRoomConfig
);

roomRouter.put(
	'/:roomId/status',
	withAuth(apiKeyValidator, accessTokenValidator(MeetUserRole.ADMIN, MeetUserRole.ROOM_MANAGER)),
	withValidRoomId,
	validateUpdateRoomStatusReq,
	authorizeRoomManagement,
	roomCtrl.updateRoomStatus
);
roomRouter.put(
	'/:roomId/roles',
	withAuth(apiKeyValidator, accessTokenValidator(MeetUserRole.ADMIN, MeetUserRole.ROOM_MANAGER)),
	withValidRoomId,
	validateUpdateRoomRolesReq,
	authorizeRoomManagement,
	roomCtrl.updateRoomRoles
);
roomRouter.put(
	'/:roomId/access',
	withAuth(apiKeyValidator, accessTokenValidator(MeetUserRole.ADMIN, MeetUserRole.ROOM_MANAGER)),
	withValidRoomId,
	validateUpdateRoomAccessReq,
	authorizeRoomManagement,
	roomCtrl.updateRoomAccess
);

// Room Member Routes
roomRouter.post(
	'/:roomId/members',
	withAuth(apiKeyValidator, accessTokenValidator(MeetUserRole.ADMIN, MeetUserRole.ROOM_MANAGER)),
	withValidRoomId,
	validateCreateRoomMemberReq,
	authorizeRoomManagement,
	roomMemberCtrl.createRoomMember
);
roomRouter.get(
	'/:roomId/members',
	withAuth(apiKeyValidator, accessTokenValidator(MeetUserRole.ADMIN, MeetUserRole.ROOM_MANAGER)),
	withValidRoomId,
	validateGetRoomMembersReq,
	authorizeRoomManagement,
	roomMemberCtrl.getRoomMembers
);
roomRouter.delete(
	'/:roomId/members',
	withAuth(apiKeyValidator, accessTokenValidator(MeetUserRole.ADMIN, MeetUserRole.ROOM_MANAGER)),
	withValidRoomId,
	validateBulkDeleteRoomMembersReq,
	authorizeRoomManagement,
	roomMemberCtrl.bulkDeleteRoomMembers
);

roomRouter.get(
	'/:roomId/members/:memberId',
	withAuth(
		apiKeyValidator,
		roomMemberTokenValidator,
		accessTokenValidator(MeetUserRole.ADMIN, MeetUserRole.ROOM_MANAGER)
	),
	withValidRoomId,
	validateGetRoomMemberReq,
	authorizeRoomMemberAccess,
	roomMemberCtrl.getRoomMember
);
roomRouter.put(
	'/:roomId/members/:memberId',
	withAuth(apiKeyValidator, accessTokenValidator(MeetUserRole.ADMIN, MeetUserRole.ROOM_MANAGER)),
	withValidRoomId,
	validateUpdateRoomMemberReq,
	authorizeRoomManagement,
	roomMemberCtrl.updateRoomMember
);
roomRouter.delete(
	'/:roomId/members/:memberId',
	withAuth(apiKeyValidator, accessTokenValidator(MeetUserRole.ADMIN, MeetUserRole.ROOM_MANAGER)),
	withValidRoomId,
	authorizeRoomManagement,
	roomMemberCtrl.deleteRoomMember
);

// The integrator's backend reads and moderates the saved chat of a room, so only the API key is accepted.
roomRouter.get(
	'/:roomId/chat/messages',
	withAuth(apiKeyValidator),
	withValidRoomId,
	validateListRoomChatMessagesReq,
	meetingCtrl.listRoomChatMessages
);
roomRouter.delete(
	'/:roomId/chat/messages/:messageId',
	withAuth(apiKeyValidator),
	withValidRoomId,
	validateChatMessageId,
	meetingCtrl.deleteRoomChatMessage
);

// Whoever manages the room reviews and moderates its files, from the integrator's backend or from the console.
roomRouter.get(
	'/:roomId/chat/files',
	withAuth(apiKeyValidator, accessTokenValidator(MeetUserRole.ADMIN, MeetUserRole.ROOM_MANAGER)),
	withValidRoomId,
	validateListRoomChatFilesReq,
	authorizeRoomManagement,
	fileCtrl.listRoomChatFiles
);
roomRouter.delete(
	'/:roomId/chat/files',
	withAuth(apiKeyValidator, accessTokenValidator(MeetUserRole.ADMIN, MeetUserRole.ROOM_MANAGER)),
	withValidRoomId,
	validateChatFileIdsReq,
	authorizeRoomManagement,
	fileCtrl.bulkDeleteRoomChatFiles
);
roomRouter.get(
	'/:roomId/chat/files/download',
	withAuth(apiKeyValidator, accessTokenValidator(MeetUserRole.ADMIN, MeetUserRole.ROOM_MANAGER)),
	withValidRoomId,
	validateChatFileIdsReq,
	authorizeRoomManagement,
	fileCtrl.bulkDownloadRoomChatFiles
);
roomRouter.delete(
	'/:roomId/chat/files/:fileId',
	withAuth(apiKeyValidator, accessTokenValidator(MeetUserRole.ADMIN, MeetUserRole.ROOM_MANAGER)),
	withValidRoomId,
	authorizeRoomManagement,
	fileCtrl.deleteRoomChatFile
);
// A participant in the meeting who reads the chat a file was sent to downloads it with the room member token they
// joined with; whoever manages the room reaches every file of it.
roomRouter.get(
	'/:roomId/chat/files/:fileId',
	withAuth(
		apiKeyValidator,
		roomMemberTokenValidator,
		accessTokenValidator(MeetUserRole.ADMIN, MeetUserRole.ROOM_MANAGER)
	),
	withValidRoomId,
	authorizeChatFileDownload,
	fileCtrl.downloadFile
);

// Internal room routes
export const internalRoomRouter: Router = Router();
internalRoomRouter.use(bodyParser.urlencoded({ extended: true }));
internalRoomRouter.use(bodyParser.json());

internalRoomRouter.get(
	'/summary',
	apiLimiter,
	withAuth(accessTokenValidator(MeetUserRole.ADMIN, MeetUserRole.ROOM_MANAGER, MeetUserRole.ROOM_MEMBER)),
	applyRoomListAccessFilters,
	roomCtrl.getRoomsSummary
);
internalRoomRouter.post(
	'/:roomId/members/token',
	tokenIssuanceLimiter,
	withValidRoomId,
	validateCreateRoomMemberTokenReq,
	setupRoomMemberTokenAuthentication,
	authorizeRoomMemberTokenGeneration,
	roomMemberCtrl.generateRoomMemberToken
);
internalRoomRouter.post(
	'/:roomId/members/:memberId/access-url',
	apiLimiter,
	withAuth(accessTokenValidator(MeetUserRole.ADMIN, MeetUserRole.ROOM_MANAGER)),
	withValidRoomId,
	authorizeRoomManagement,
	roomMemberCtrl.regenerateRoomMemberAccessUrl
);
internalRoomRouter.post(
	'/:roomId/members/token/refresh',
	tokenIssuanceLimiter,
	withValidRoomId,
	roomMemberCtrl.refreshRoomMemberToken
);
