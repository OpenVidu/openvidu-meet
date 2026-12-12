## ADDED Requirements

### Requirement: Mentioning with @

While a participant holding `chatRead` and `chatWrite` types `@` in the chat input, it SHALL list `@meeting` first and then the other participants holding `chatRead`, filtered by what follows `@`, telling apart by role or join time names that differ only in accents or case; Enter inserts the `@name` chosen with the arrows. A participant who leaves SHALL leave the list. A message SHALL mention each inserted participant whose `@name` it still holds, and the whole meeting when it holds `@meeting`.

#### Scenario: Mentioning someone

- **GIVEN** `ana`, `luis` and `sara` holding `chatRead` in a meeting, `ana` also holding `chatWrite`
- **WHEN** `ana` types `can you check it, @lu`, chooses `luis` with the arrows, presses Enter and sends the message
- **THEN** the message reads `can you check it, @luis` and mentions `luis`

#### Scenario: The list

- **GIVEN** `ana` holding `chatWrite` in a meeting with `luis`, who holds `chatRead`, and `pedro`, who does not
- **WHEN** she types `@` in the chat input
- **THEN** the list shows `@meeting` first, then `luis`, and neither `ana` nor `pedro`

#### Scenario: Names that read the same

- **GIVEN** a meeting with a moderator named `Ana López` and a speaker named `ana lopez`
- **WHEN** another participant types `@Ana`
- **THEN** both are listed, the first marked as moderator

#### Scenario: Someone who leaves

- **GIVEN** `ana` with the `@` list open showing `luis`
- **WHEN** `luis` leaves the meeting
- **THEN** the list no longer shows `luis`

#### Scenario: Mentioning the whole meeting

- **GIVEN** a speaker holding `chatWrite`
- **WHEN** they insert `@meeting` and send `@meeting we start in 5 minutes`
- **THEN** the message mentions the whole meeting

#### Scenario: Removed from the text

- **GIVEN** `ana` who inserted `@luis` in the input
- **WHEN** she deletes `@luis` from the text and sends the message
- **THEN** the message mentions nobody

### Requirement: How a mention shows

A message that mentions a participant, by name or the whole meeting, SHALL show highlighted to them, live and from the history, and every participant SHALL see highlighted in its text the `@name` of each mention it carries. Who is mentioned SHALL come from the message's `mentions`, never from its text alone. A deleted message SHALL show as deleted, without highlight.

#### Scenario: Highlighted for the mentioned participant

- **GIVEN** `sara` with the chat panel open
- **WHEN** `ana` sends `@Sara Díaz can you send the proposal?` mentioning her
- **THEN** `sara` sees the message highlighted and `@Sara Díaz` highlighted in it
- **AND** `luis` sees `@Sara Díaz` highlighted and the message not highlighted

#### Scenario: Text that names someone not mentioned

- **GIVEN** a message whose text reads `@luis hello` and whose `mentions` is empty
- **WHEN** `luis` sees it
- **THEN** the message is not highlighted for him and `@luis` is not highlighted

#### Scenario: From the history

- **GIVEN** a room that saves its chat where `ana` mentioned the member `sara` in an earlier part of the meeting
- **WHEN** `sara` reloads the page and opens the chat panel
- **THEN** that message shows highlighted to her, with no notice

#### Scenario: Deleted mention

- **GIVEN** `sara` whose chat shows a message of `ana` that mentions her
- **WHEN** `ana` deletes it
- **THEN** `sara` sees it as deleted, without highlight

### Requirement: Mention notice

While the chat panel is closed, a new message that mentions the participant SHALL raise, instead of the new-message notice, a notice reading "<sender> mentioned you" with its text and, only while they hold `chatWrite`, a field to reply; using it opens the chat, and sending from the field replies to that message and closes it. The chat button SHALL show a mention mark beside the unread count until the chat opens, they reply from the notice or no unread mention is left; the count stays.

#### Scenario: Mentioned with the chat closed

- **GIVEN** `sara` with the chat panel closed
- **WHEN** `ana` sends a message that mentions her
- **THEN** a notice reads "Ana López mentioned you" with the message's text and a field to reply, and a sound plays
- **AND** the chat button shows the mention mark and the unread count goes up by one

#### Scenario: Using the notice

- **GIVEN** `sara` with a mention notice on screen
- **WHEN** she uses it
- **THEN** the chat panel opens showing the message, and the mention mark goes away

#### Scenario: Replying from the notice

- **GIVEN** `sara` with the chat panel closed, an unread count of 3 and a mention notice from `ana`
- **WHEN** she types `on it` in the notice's field and sends it
- **THEN** every participant holding `chatRead` sees `on it` from `sara` as a reply to `ana`'s message
- **AND** the notice closes, the mention mark goes away and the unread count stays at 3

#### Scenario: Read-only participant mentioned

- **GIVEN** `sara` holding `chatRead` but not `chatWrite`, with the chat panel closed
- **WHEN** `ana` sends a message that mentions her
- **THEN** the mention notice is raised and shows no field to reply

#### Scenario: Mentioning the whole meeting

- **GIVEN** `luis` and `sara` with the chat panel closed
- **WHEN** `ana` sends a message that mentions the whole meeting
- **THEN** both get a mention notice and `ana` gets none

#### Scenario: Mention added by an edit

- **GIVEN** `sara` with the chat panel closed
- **WHEN** `ana` edits one of her messages to mention her
- **THEN** no notice is raised, no sound plays and neither the unread count nor the mention mark changes
- **AND** once `sara` opens the chat panel, the message shows highlighted to her

### Requirement: How long a mention notice stays

The mention notice SHALL stay until it is used or closed, its message is deleted, the chat panel is opened, or a newer mention notice replaces it. While one is on screen, a newer message that does not mention the participant, a system message included, SHALL raise no notice and no sound and only add to the unread count.

#### Scenario: Plain message after a mention

- **GIVEN** `sara` with a mention notice from `ana` on screen
- **WHEN** `luis` sends a message that does not mention her
- **THEN** the mention notice stays, no other notice is raised, no sound plays and the unread count goes up by one

#### Scenario: Newer mention

- **GIVEN** `sara` with a mention notice from `ana` on screen
- **WHEN** `luis` sends a message that mentions her
- **THEN** the notice of `luis`'s message replaces the one of `ana`'s

#### Scenario: Panel opened from the toolbar

- **GIVEN** `sara` with a mention notice on screen
- **WHEN** she opens the chat panel with the chat button
- **THEN** the notice closes and the mention mark goes away

#### Scenario: Mentioning message deleted

- **GIVEN** `sara` with the chat panel closed and the mention notice of `ana`'s message on screen
- **WHEN** `ana` deletes that message
- **THEN** the notice closes, the unread count goes down by one and the mention mark goes away

### Requirement: Mentions with the chat panel open

With the chat panel open, a message that mentions the participant SHALL raise no notice and no sound and SHALL arrive highlighted. While the participant reads earlier messages, the new-messages button SHALL say that they were mentioned, with the count of new messages.

#### Scenario: Panel open at the end

- **GIVEN** `sara` with the chat panel open at the newest message
- **WHEN** `ana` sends a message that mentions her
- **THEN** no notice is raised, no sound plays and the message shows highlighted

#### Scenario: Panel scrolled up

- **GIVEN** `sara` with the chat panel open, scrolled up to an earlier message
- **WHEN** `luis` sends a message and `ana` sends one that mentions her
- **THEN** the list stays where she scrolled and the button reads "You were mentioned · 2 new"

### Requirement: What a message's mentions carry

A message SHALL carry `mentions`, each `{ type: 'meeting' }` or `{ type: 'participant', participantIdentity, participantName }`, in the `chatMessageReceived` and `chatMessageUpdated` webhooks and events and in the history (see the typings and the OpenAPI); its text SHALL keep each `@name` as typed. A list over 50 entries or 8 KB as JSON SHALL be dropped whole. In a meeting that saves its chat the server SHALL store them with the message; an edit SHALL replace them and a deletion drop them.

#### Scenario: Webhook of a mention

- **GIVEN** a registered webhook subscribed to `chatMessageReceived` and a meeting of a room that saves its chat
- **WHEN** `ana` sends `@Sara Díaz can you send the proposal?` mentioning `sara`
- **THEN** the webhook's `data.text` is that text and `data.mentions` holds `{ type: 'participant' }` with `sara`'s `participantIdentity` and `participantName`

#### Scenario: Event of a mention of the meeting

- **GIVEN** an embedded participant holding `chatRead` in a meeting of a room that does not save its chat
- **WHEN** another participant sends `@meeting we start in 5 minutes` mentioning the meeting
- **THEN** the host receives `chatMessageReceived` whose `mentions` holds `{ type: 'meeting' }`

#### Scenario: Someone who left

- **GIVEN** a room that saves its chat where `ana` mentioned `dave`, who then left the meeting
- **WHEN** a participant who joins later opens the chat panel
- **THEN** the message's text shows `@dave` highlighted

#### Scenario: Edit replaces the mentions

- **GIVEN** a registered webhook subscribed to `chatMessageUpdated` and a message of `ana` in a room that saves its chat that mentions `luis`
- **WHEN** `ana` edits it to mention `sara` instead
- **THEN** the `chatMessageUpdated` webhook's `mentions` holds only `sara`, and a participant who joins sees `sara`'s mention only

#### Scenario: Deletion drops the mentions

- **GIVEN** a registered webhook subscribed to `chatMessageDeleted` and a message that mentions `sara` in a room that saves its chat
- **WHEN** its author deletes it
- **THEN** the `chatMessageDeleted` webhook carries no `mentions`

## MODIFIED Requirements

### Requirement: New-message notice

While the chat panel is closed, a message from another participant SHALL raise a notice naming the sender with an action that opens the chat, play a sound and add to the unread count on the chat button; a message that mentions the participant SHALL raise the notice of `Mention notice` instead. A newer message SHALL replace the notice on screen, but for a mention notice: while one is on screen, a newer message that does not mention the participant, a system message included, SHALL raise no notice and no sound and only add to the unread count (`How long a mention notice stays`). Opening the panel SHALL clear the unread count. The participant's own messages, sent from a mention notice or by `chatSendMessage` with the panel closed, SHALL NOT add to it. Messages loaded from the history, received while the connection was lost in a room that saves its chat and whose `chat.history` is not `none` until its history reloads, received before the participant's chat appeared, or forwarded while unconfirmed (`What a participant who joins sees`, `Messages still being saved reach those who join`) are not new messages.

#### Scenario: Message with the panel closed

- **GIVEN** a participant with the chat panel closed
- **WHEN** another participant sends a message
- **THEN** a notice names the sender and offers to open the chat
- **AND** using it opens the chat panel showing the message

#### Scenario: No messages yet

- **GIVEN** a participant who has just joined a meeting without messages
- **WHEN** the meeting is shown
- **THEN** the chat button shows no unread count

#### Scenario: Mention instead of the notice

- **GIVEN** a participant with the chat panel closed
- **WHEN** another participant sends a message that mentions them
- **THEN** only the mention notice is raised for it

#### Scenario: Own message with the panel closed

- **GIVEN** an embedded participant with the chat panel closed and an unread count of 2
- **WHEN** the host calls `chatSendMessage({ text: 'hello' })`
- **THEN** the unread count stays at 2 and the host receives `chatMessageReceived` for it

### Requirement: New messages while reading earlier ones

With the chat panel open and scrolled to its end, a new message SHALL keep the list at its end. Scrolled up, a message from another participant SHALL NOT move the list: a button SHALL count the messages received since, saying so when one of them mentions the participant (`Mentions with the chat panel open`), and using it, or scrolling to the end, SHALL show the newest message and remove the button. A message the participant sends SHALL scroll to the end.

#### Scenario: Scrolled up when a message arrives

- **GIVEN** a participant with the chat panel open, scrolled up to an earlier message
- **WHEN** another participant sends two messages
- **THEN** the list stays where the participant scrolled and a button reads "2 new messages"
- **AND** using the button shows the newest message and removes the button

#### Scenario: At the end when a message arrives

- **GIVEN** a participant with the chat panel open at the newest message
- **WHEN** another participant sends a message
- **THEN** the list shows that message and no button appears

#### Scenario: Sending while scrolled up

- **GIVEN** a participant with the chat panel open, scrolled up to an earlier message
- **WHEN** they send `hello`
- **THEN** the list scrolls to show `hello`

#### Scenario: Scrolled up when a mention arrives

- **GIVEN** a participant with the chat panel open, scrolled up to an earlier message
- **WHEN** another participant sends a message that mentions them
- **THEN** the button reads "You were mentioned · 1 new"

### Requirement: chatSendMessage command

The embedded command `chatSendMessage(message)` SHALL send `message.text` to the meeting's chat as the local participant, exactly as if they typed it, gated by `chatWrite` (execution rules in `embedded-api`), as a reply to the message the chat shows with `message.replyTo.messageId` when it is given, and mentioning what `message.mentions` lists. A blank text or one longer than 500 characters SHALL be rejected with a console warning, and so SHALL the command in a room whose chat is disabled, for a participant without `chatRead`, with a `replyTo` naming no shown message, two of them, a system or a deleted one, and with malformed `mentions` or a list over 50 entries or 8 KB as JSON.

#### Scenario: Host sends a message

- **GIVEN** an embedded participant holding `chatWrite` who has joined the meeting
- **WHEN** the host calls `chatSendMessage({ text: 'hello' })`
- **THEN** every participant holding `chatRead` sees `hello` from that participant
- **AND** the host receives `chatMessageReceived` for it

#### Scenario: Host sends a reply

- **GIVEN** an embedded participant holding `chatWrite` whose chat shows a message the host learned through `chatMessageReceived`
- **WHEN** the host calls `chatSendMessage({ text: 'yes, at ten', replyTo: { messageId } })` with its `messageId`
- **THEN** every participant holding `chatRead` sees `yes, at ten` with a quote of that message
- **AND** the host receives `chatMessageReceived` whose `replyTo` holds that `messageId` and its sender's `participantIdentity`

#### Scenario: Host mentions a participant

- **GIVEN** an embedded participant holding `chatWrite` in a meeting with `sara`, whose identity the host learned through `participantJoined`
- **WHEN** the host calls `chatSendMessage({ text: '@Sara Díaz please check', mentions: [{ type: 'participant', participantIdentity, participantName: 'Sara Díaz' }] })`
- **THEN** `sara` gets the mention notice, or the message highlighted with the panel open, and `@Sara Díaz` shows highlighted to everyone

#### Scenario: Malformed mentions

- **GIVEN** an embedded participant holding `chatWrite`
- **WHEN** the host calls `chatSendMessage` with `mentions` `[{ type: 'participant' }]`
- **THEN** the command is rejected with a console warning and nobody receives a message

#### Scenario: Mentions too large

- **GIVEN** an embedded participant holding `chatWrite`
- **WHEN** the host calls `chatSendMessage` with 50 well-formed `mentions` whose identities and names hold 256 characters each
- **THEN** the command is rejected with a console warning and nobody receives a message

#### Scenario: Reply to an unknown message

- **GIVEN** an embedded participant holding `chatWrite`
- **WHEN** the host calls `chatSendMessage` with a `replyTo` whose `messageId` the chat does not show
- **THEN** the command is rejected with a console warning and nobody receives a message

#### Scenario: Reply to a system message

- **GIVEN** an embedded participant holding `chatWrite` whose chat shows a system message
- **WHEN** the host calls `chatSendMessage` with a `replyTo` naming it
- **THEN** the command is rejected with a console warning and nobody receives a message

#### Scenario: Command without the permission

- **GIVEN** an embedded participant without `chatWrite`
- **WHEN** the host calls `chatSendMessage({ text: 'hello' })`
- **THEN** the command is rejected and nobody receives a message

#### Scenario: Text too long

- **GIVEN** an embedded participant holding `chatWrite`
- **WHEN** the host calls `chatSendMessage` with a text of 501 characters
- **THEN** the command is rejected with a console warning and nobody receives a message

### Requirement: chatEditMessage command

The embedded command `chatEditMessage({ messageId, text, mentions })` SHALL edit to `text` the message with that `messageId`, one of their own the chat shows sent with their current identity (a user's or identified guest's of any meeting, an anonymous participant's only from their current join), gated by `chatWrite` (see `embedded-api`); `mentions`, when given, SHALL replace the message's mentions, and without it they SHALL stay. An edit SHALL notify nobody. An unchanged text and mentions SHALL change nothing. An unknown, deleted or system message, any other one, a blank text or one over 500 characters, malformed `mentions` or a list over 50 entries or 8 KB as JSON, chat off or no `chatRead` SHALL be rejected with a console warning.

#### Scenario: Host edits a message

- **GIVEN** an embedded participant holding `chatWrite` who sent a message the host learned through `chatMessageReceived`
- **WHEN** the host calls `chatEditMessage({ messageId, text: 'see you at 6' })` with its `messageId`
- **THEN** every participant holding `chatRead` sees `see you at 6` marked "edited"
- **AND** the host receives `chatMessageUpdated` for it

#### Scenario: Host replaces the mentions

- **GIVEN** an embedded participant's message that mentions `luis`
- **WHEN** the host calls `chatEditMessage` with its `messageId`, a new text and `mentions` naming only `sara`
- **THEN** the message mentions only `sara`, and neither `sara` nor `luis` gets a notice

#### Scenario: Mentions left out

- **GIVEN** an embedded participant's message that mentions `luis`
- **WHEN** the host calls `chatEditMessage` with its `messageId` and a new text, without `mentions`
- **THEN** the message still mentions `luis`

#### Scenario: Same text

- **GIVEN** an embedded participant whose message reads `see you at 5`
- **WHEN** the host calls `chatEditMessage` with that `messageId` and `see you at 5`
- **THEN** nothing changes and the host receives no `chatMessageUpdated`

#### Scenario: Another participant's message

- **WHEN** the host calls `chatEditMessage` with the `messageId` of a message another participant sent
- **THEN** the command is rejected with a console warning and nothing changes

#### Scenario: Unknown message

- **WHEN** the host calls `chatEditMessage` with a `messageId` the chat does not show
- **THEN** the command is rejected with a console warning and nothing changes

#### Scenario: Deleted message

- **GIVEN** an embedded participant whose own message was deleted by a moderator
- **WHEN** the host calls `chatEditMessage` with its `messageId`
- **THEN** the command is rejected with a console warning and the message stays deleted

#### Scenario: Text too long

- **WHEN** the host calls `chatEditMessage` with a text of 501 characters
- **THEN** the command is rejected with a console warning and nothing changes

#### Scenario: Without chatRead

- **GIVEN** an embedded participant holding `chatWrite` but not `chatRead`
- **WHEN** the host calls `chatEditMessage`
- **THEN** the command is rejected with a console warning and nothing changes

#### Scenario: Without the permission

- **GIVEN** an embedded participant without `chatWrite`
- **WHEN** the host calls `chatEditMessage`
- **THEN** the command is rejected and no participant sees a change

### Requirement: System messages raise a notification with a preview

While the chat panel is closed, a system message SHALL raise, in the bottom-right corner of the meeting, a notification titled "Notice" that previews its text, cut with an ellipsis after two lines, with an action that opens the chat; it SHALL play the sound and add to the unread count as a participant's message does (`New-message notice`). A newer message SHALL replace the notification on screen, but while a mention notice is on screen a system message SHALL raise none and only add to the unread count (`How long a mention notice stays`). System messages that are not new messages in the sense of `New-message notice` SHALL raise none.

#### Scenario: Panel closed

- **GIVEN** a participant with the chat panel closed
- **WHEN** the integrator sends the system message `The session ends in 5 minutes`
- **THEN** a notification titled "Notice" shows `The session ends in 5 minutes` in the bottom-right corner of the meeting
- **AND** the chat button's unread count goes up by one
- **AND** using the notification opens the chat panel showing the message

#### Scenario: Long text

- **GIVEN** a participant with the chat panel closed
- **WHEN** the integrator sends a system message of 500 characters
- **THEN** the notification shows its first two lines ending in an ellipsis

#### Scenario: Panel open

- **GIVEN** a participant with the chat panel open
- **WHEN** the integrator sends a system message
- **THEN** no notification is raised and the message shows in the panel

#### Scenario: Loaded from the history

- **GIVEN** a meeting of a room that saves its chat where a system message was sent
- **WHEN** a participant joins with the chat panel closed
- **THEN** no notification is raised for it

#### Scenario: Mention notice on screen

- **GIVEN** a participant with the chat panel closed and a mention notice on screen
- **WHEN** the integrator sends a system message
- **THEN** the mention notice stays, no "Notice" notification is raised and the unread count goes up by one
