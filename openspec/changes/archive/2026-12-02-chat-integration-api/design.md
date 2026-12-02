# Design

## Context

After `chat-history` and `chat-history-across-meetings`, a participant's message travels as a LiveKit text stream on the
chat topic, addressed by the sender's browser to the participants whose metadata grants `chatRead` and, in a room that
saves, to the hidden saver `meet.chatStore`. The replica holding the saver stores it in the `MeetChatMessage`
collection (unique per room, sender identity and `messageId`) and confirms it to the sender with the signal
`meet_chat_message_saved` (`RoomServiceClient.sendData`). The internal `chatListMessages` serves the history. Server
signals reach browsers through `FrontendEventService.sendSignal`, which is how reactions reach every participant and
how the frontend's `MeetingEventHandlerService` turns them into embedded events (`participantReactionSent`). The chat
notice is `ChatService.announceMessage`, a `NotificationService` notification of kind `chat-message`.

## Decisions

### REST operation

`POST /api/v1/meetings/{roomId}/chat/messages`, `operationId` `chatSendMessage`, in the public `meetings` router with
`withAuth(apiKeyValidator)` only; the internal `GET` on the same path under `/internal-api/v1` is unaffected. The body
is validated by a zod schema reusing the chat text limit the saver applies (trimmed, 1 to 500 characters, 422
otherwise; the stored and sent `text` is the trimmed one). A new `ChatSystemMessageService.send(roomId, text)`:

1. reads the room (404 if absent) and the LiveKit room through `findRoomOrUnavailable` (404 if absent or not a Meet
   meeting, `checkIfMeetingBelogsToOpenViduMeet`; 503 when the media server refuses the connection), and answers 409
   when `config.chat.enabled` is false;
2. builds the message: `messageId` a new UUID per call, `meetingId` the LiveKit room sid, `meetingStartDate` from the
   room metadata as the saver reads it, `channel` `all`, `participant` `{ type: 'system' }`;
3. when the meeting saves its chat (`MeetRoomHelper.metadataSavesChat`), stores it through
   `ChatMessageRepository.save`, which gives it MongoDB's `sendDate` (500 and nothing delivered if it fails); any
   replica can do it, the saver is not involved; in a meeting that does not save, `sendDate` is the replica's clock;
4. lists the meeting's participants and, when some hold `chatRead` (the same metadata rule senders apply), sends them
   the signal `meet_chat_system_message` with the message; with none it sends nothing, since `sendData` with no
   destination reaches everyone;
5. for a stored message, sends the `chatMessageReceived` webhook with the stored message.

A failure to list the participants after storing is logged and still answers 201, as the message is in the history and
its webhook is sent; the `chatRead` check reads `permissions.chatRead` through `MeetParticipantHelper.parseMeetingMetadata`.
A meeting that ends between the lookup and the signal still answers 201: `sendSignal` logs and swallows the failure,
and nobody is left to receive it.

Storing before delivering means a participant who joins in between finds it in the history and may also receive it
live; the panel shows a system message once per `messageId`. A storage failure answers 500
and delivers nothing. Signals carry no end-to-end encryption, which the decision on encrypted rooms accepts: the text
comes from the integrator, not from a participant.

### Webhook

`MeetWebhookEventType.CHAT_MESSAGE_RECEIVED = 'chatMessageReceived'`, payload `MeetChatMessage` (it names its room
through `roomId`). `ChatMessageRepository.save` returns the stored message, with the `sendDate` MongoDB gave it, when
its upsert created the document, and `undefined` when it was already stored; the saver sends the webhook only with what
it returns, never for a resend. A replica that stops between storing and sending loses that webhook (dispatch is in
memory), hence "at most once". Dispatch is a new `sendChatMessageReceivedWebhook` in `WebhookDispatcherService`
(registry filter by event and room, signing, retries), not awaited by the saver.

### Embedded event and command

`EmbeddedEventName.CHAT_MESSAGE_RECEIVED`, payload `MeetChatMessage`. `ChatService` exposes each message it appends
with `quiet` false (received text streams, the participant's own message when sent, `meet_chat_system_message`
signals); forwarded, held and recovered messages arrive with `quiet` true and history pages do not pass there, so they
are left out. `MeetingEventHandlerService`, which already emits the embedded events, emits `chatMessageReceived` for
each in embedded modes. The payload is built from what the browser has: `messageId` from the stream attribute (every
message the browser sends now carries a new `messageId`, whether the meeting saves or not; the saver still stores only
in a meeting that saves), `meetingId` from the LiveKit room sid, `meetingStartDate` from the metadata, `sendDate` the
local time, and `participant` from the sender's participant model (`identity`, `name` and the `type` it already
reports) or the system message's.

`EmbeddedCommandName.CHAT_SEND_MESSAGE = 'chatSendMessage'`, payload `{ message: { text: string } }`, `@permission
chatWrite`, default phase rule (only in the meeting). It calls the same `ChatService` send method the composer uses
after the composer's own checks (blank, length, chat enabled, and `chatRead`, without which the media server refuses
the data), so the saver, the resend buffer and the confirmation
work unchanged. Both are added to the contract test that freezes the lists, the alias maps need nothing, and the
testapp gains a "Send chat message" control and logs the event.

### Panel and notification

The panel's message model gains `system: true` for `participant.type` `system` (live signal or history page); the
template renders it as a centred notice line (text with links, time) with no avatar, name or label. The notification
for a new system message uses `NotificationService` with kind `chat-message`, title "Notice" and the text as a
two-line clamped preview, placed in the bottom-right corner above the toolbar (a bottom-right position option on
`NotificationService`, whose notifications stack top-right today), with the same action, duration, sound and unread count
as `announceMessage`; it replaces the
notice on screen like any newer message. New i18n keys in every language file.

### Typings

`MeetChatMessage` stays as is and becomes part of the public contract (REST schema, webhook and event payloads). New
`MeetSignalType.MEET_CHAT_SYSTEM_MESSAGE` with payload `MeetChatMessage`. The OpenAPI gains a public
`meet-chat-message.yaml` schema (moving the internal one's shared part, the internal one adding `formerMember`), the
operation, its examples, and the `chatMessageReceived` webhook.

## Risks / Trade-offs

- A burst of REST calls has no rate limit (phase 1 decision); each call lists the meeting's participants once.
- An integrator subscribed to every event type now receives one webhook per saved chat message; the `events` filter of
  a webhook already lets it opt out.
- The embedded event's `sendDate` in a room that saves is the browser's time while the webhook's is the server's; the
  `messageId` ties them together.
