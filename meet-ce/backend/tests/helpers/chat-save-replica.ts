import { container } from '../../src/config/dependency-injector.config.js';
import { ChatMessageRepository } from '../../src/repositories/chat-message.repository.js';
import { FileRepository } from '../../src/repositories/file.repository.js';
import { RoomRepository } from '../../src/repositories/room.repository.js';
import { ChatAccessService } from '../../src/services/chat-access.service.js';
import { ChatMessageStoreService } from '../../src/services/chat-message-store.service.js';
import { ChatChangeStoreService } from '../../src/services/chat-change-store.service.js';
import { ChatSaveLimiter } from '../../src/services/chat-save-limiter.js';
import { ChatSaveRealtimeHandler } from '../../src/services/chat-save-realtime.handler.js';
import { FileService } from '../../src/services/file.service.js';
import { FrontendEventService } from '../../src/services/frontend-event.service.js';
import { LiveKitService } from '../../src/services/livekit.service.js';
import { LoggerService } from '../../src/services/logger.service.js';
import { TokenService } from '../../src/services/token.service.js';
import { WebhookDispatcherService } from '../../src/services/webhook-dispatcher.service.js';
import { WebSocketReplica } from './websocket-replica.js';

/**
 * Checks the signature of a room member token and reads what it carries, and nothing else, so that a meeting
 * made straight in LiveKit, with no room of Meet behind it, can open saving connections.
 */
export const signatureOnlyTokens = (): TokenService => {
	const tokenService = container.get(TokenService);
	return {
		verifyRoomMemberToken: async (token: string) => {
			const claims = await tokenService.verifyToken(token);
			return {
				participantIdentity: claims.sub,
				participantName: claims.name,
				metadata: tokenService.parseRoomMemberTokenMetadata(claims.metadata!),
				room: {}
			};
		}
	} as unknown as TokenService;
};

/** A limiter whose clock the test moves, counting what it was asked and what it refused. */
export class TestChatSaveLimiter extends ChatSaveLimiter {
	time = 1_000_000;
	asked = 0;
	refused = 0;

	override take(roomId: string, participantIdentity: string): boolean {
		this.asked++;
		const allowed = super.take(roomId, participantIdentity);

		if (!allowed) this.refused++;

		return allowed;
	}

	protected override now(): number {
		return this.time;
	}
}

/** A replica this process plays that holds saving connections, over the services of the process. */
export class ChatSaveReplica extends WebSocketReplica {
	readonly handler: ChatSaveRealtimeHandler;

	constructor({
		save,
		tokenService = container.get(TokenService),
		limiter = new ChatSaveLimiter()
	}: { save?: ChatMessageRepository['save']; tokenService?: TokenService; limiter?: ChatSaveLimiter } = {}) {
		super();
		const logger = container.get(LoggerService);
		const repository = container.get(ChatMessageRepository);
		const webhookDispatcher = container.get(WebhookDispatcherService);
		const chatAccess = container.get(ChatAccessService);
		const fileRepository = container.get(FileRepository);
		this.handler = new ChatSaveRealtimeHandler(
			this,
			tokenService,
			container.get(LiveKitService),
			new ChatMessageStoreService(
				logger,
				save ? ({ save } as ChatMessageRepository) : repository,
				webhookDispatcher,
				chatAccess,
				fileRepository
			),
			new ChatChangeStoreService(
				logger,
				repository,
				webhookDispatcher,
				chatAccess,
				container.get(FileService),
				container.get(RoomRepository),
				container.get(FrontendEventService)
			),
			logger,
			limiter
		);
	}
}
