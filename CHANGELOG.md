# Changelog

Every release groups its `Added`, `Improved` and `Fixed` entries by who the change reaches:

- **Integration**: the REST API, the webhooks and the embedded API, the surfaces a host
  application is built against.
- **UI**: the meeting and the console, what a person using Meet sees.
- **Deployment**: configuration, limits and running the server.

## 3.11.0 (unreleased)

### Upgrade notes

- **Media server:** Meet 3.11.0 needs the OpenVidu media server of its OpenVidu release, which restricts the data each participant publishes and receives. With another LiveKit server, system messages and waiting list notices reach every participant of the meeting.
- **Chat files:** Chat messages with files carry an empty `text` when the sender wrote none, so an application that shows only `text` can receive an empty message.

### Added

#### Integration

- **Saved chat:** Added the `config.chat.persist` room setting to save the chat of a room's meetings on the server, and `config.chat.history` to choose what people who join see: no earlier messages, the current meeting or also earlier meetings (`current_meeting` by default; rooms that existed before the upgrade take it too). Rooms created through the REST API save their chat unless `chat.persist` is `false`; rooms that existed before the upgrade keep not saving. Nothing is saved in rooms with end-to-end encryption. See the [Room configuration schema][3.11-room-config].
- **Chat integration:** Added the `chatSendMessage` REST operation (`POST /api/v1/meetings/{roomId}/chat/messages`, API key) to send a system message to the participants of a running meeting, the `chatMessageReceived` webhook for every saved chat message and the `chatMessageReceived` event and `chatSendMessage` command of the [embedded API][3.11-embedded]. See the [REST API reference][3.11-chat-send].
- **Chat reactions:** Added the `chatMessageReactionsChanged` webhook and embedded event, sent when a participant adds or removes a reaction on a chat message and always carrying its `channel`, and the `chatReactToMessage` command of the [embedded API][3.11-embedded]. Chat messages of the history and the API carry their `reactions`.
- **Chat editing:** Added the `chatMessageUpdated` webhook, sent for each edit stored in a room that saves its chat, and the `chatMessageUpdated` event and `chatEditMessage` command of the [embedded API][3.11-embedded]. Chat messages of the history and the API carry their `editDate` once edited.
- **Chat deleting:** Added the `chatMessageDeleted` webhook, sent for each deletion stored in a room that saves its chat, and the `chatMessageDeleted` event and `chatDeleteMessage` command of the [embedded API][3.11-embedded]. The new `chatAdmin` permission, on for the moderator role, lets a participant delete other participants' chat messages. Chat messages of the history and the API carry their `deleteDate` and `deletedBy` once deleted.
- **Chat replies:** Chat messages of the history, the API and the `chatMessageReceived` webhook and embedded event carry `replyTo` (the `messageId` and `participantIdentity` of the message they answer), and the `chatSendMessage` command of the [embedded API][3.11-embedded] accepts `replyTo` with the `messageId` of the message to answer. The `chatSendMessage` REST operation sends no replies.
- **Chat mentions:** Chat messages of the history, the API and the `chatMessageReceived` and `chatMessageUpdated` webhooks and embedded events carry `mentions` (`{ type: 'meeting' }` or `{ type: 'participant', participantIdentity, participantName }`), and the `chatSendMessage` and `chatEditMessage` commands of the [embedded API][3.11-embedded] mention a participant with `@participantIdentity` in the text and `@meeting` the whole meeting. The `chatSendMessage` REST operation sends no mentions.
- **Moderators chat:** Chat messages, events and webhooks carry `channel`, `all` or `moderators`, and the `chatSendMessage` command and REST operation take it (`all` by default). The four chat webhooks also carry the moderators' messages, so an application that shows the chat to everyone has to filter by `channel` first. See the [embedded API][3.11-embedded].
- **Chat files:** Chat messages carry `files` (`fileId`, `name`, `mimeType`, `sizeBytes`) in the history, the `chatMessageReceived` and `chatMessageUpdated` webhooks and the embedded events, and the new `fileDownload` REST operation (`GET /api/v1/rooms/{roomId}/files/{fileId}`) serves a file to those who read its chat with a room member token, and to a backend with the API key for the files the room keeps, except those of encrypted meetings. The `chatSendMessage` command takes `files` besides `text`, so the host application sends files as the participant. The new `config.file.enabled` room setting, `true` in new rooms and `false` in rooms that existed before the upgrade, and the `fileShare` permission, on for both roles, let participants share them. See the [Room configuration schema][3.11-room-config] and the [REST API reference][3.11-file-download].

#### UI

- **Saved chat:** Participants who join, reload or reconnect to a meeting of a room that saves its chat, or are granted `chatRead`, see no earlier messages, the messages of the meeting in progress or also those of earlier meetings, as the room is set, 20 at a time on scrolling up and each meeting under a dated divider. The room wizard gains a "Save the room's chat" toggle and the question "People who join the meeting see" in the Meeting step. Messages of senders who no longer have access to the room are labelled "Former member". Messages of anonymous participants are labelled "Anonymous" in every room.
- **Chat reactions:** Participants react to chat messages with the eight meeting reactions from an action bar that appears over each message, with a menu to copy its text; each reaction shows its count and, on hover, who reacted. Reactions of a room that saves its chat show to people who join later.
- **Chat editing:** Participants with `chatWrite` edit their own chat messages from the message menu or with the up arrow in the empty input; an edited message keeps its place and reactions and shows "edited", with the time of the edit on hover. In a room that saves its chat the edit shows to people who join later.
- **Chat deleting:** Participants with `chatWrite` delete their own chat messages from the message menu, and those with `chatAdmin` delete anyone's, after a confirmation. A deleted message stays as a line that says who deleted it, a participant or a moderator, without its text or reactions. In a room that saves its chat the deletion shows to people who join later. The room wizard and the member form gain the `chatAdmin` toggle.
- **Chat replies:** Participants with `chatWrite` reply to chat messages from the message bar or menu; the reply shows a quote of the original above its text, and using the quote scrolls to the original, loading earlier messages if needed, and highlights it. The quote shows the original's current text, "Deleted message" or "Message not available". Replies work in every chat, also in rooms that do not save it.
- **Chat mentions:** Participants with `chatWrite` type `@` in the chat input to mention a participant of the meeting or the whole meeting with `@meeting`. A mention highlights the message and the name in it for the mentioned participant and, with the chat closed, raises a "mentioned you" notice with a field to reply without opening the chat and a mention mark on the chat button.
- **Chat emoji:** Participants with `chatWrite` add emoji from a picker with every Unicode emoji, search, skin tone and favourites, opened from the chat input; its data is served by the Meet server and downloaded the first time it opens. A message of one to three emoji shows them at double size, and a counter shows from 450 of the 500 characters, where an emoji counts its text units. Narrow touch screens have no picker button.
- **Moderators chat:** Every room with chat has a second chat that only moderators read and write, with the `chatRead` and `chatWrite` permissions and no setting of its own. A moderator's chat panel opens on a list of the two chats with their last message and unread count, the moderators one labelled "Moderators only"; moderators who are promoted or demoted gain or lose it during the meeting.
- **Typing notice:** The chat panel shows who is typing in each chat, above the input and, for moderators, in the list of the two chats, only to the participants who can read that chat.
- **System messages:** Messages sent through the API show in the chat as a centred notice without a sender name, and raise a "Notice" notification with a preview while the chat panel is closed.
- **Chat files:** Participants with `fileShare` attach files to a chat message with a button, by pasting or by dropping them, and the message is sent once they have uploaded; a file that failed offers Retry and Remove and holds the message back, and one that is refused (too large, not allowed, empty) says why and stays out. Images and the first page of PDFs show a preview in the message, video and audio play in it, and any other file is a card with a download button. PDF previews show the name and size of the file. Images, PDF, Markdown, text and CSV open for the participant alone in a viewer next to the chat, with the videos of the meeting in a column on its left, and the viewer moves between the files of the message. Files of the moderators chat stay among the moderators. Deleting a message deletes its files. The room wizard gains a "Share files" toggle. In rooms with end-to-end encryption files are shared too: the browser encrypts them with a key derived from the meeting's key, the server stores them without being able to read them and deletes them when the meeting ends. A list of the shared files of each chat, opened from its header, shows them newest first, filtered by All, Documents, Images or Multimedia, and opens or downloads each one.

#### Deployment

- **Chat files:** Added `MEET_FILE_MAX_SIZE_MB` (50 by default) and `MEET_FILE_ALLOWED_TYPES` (a list of extensions) to set the size and the types of the files shared in the chat. Files are stored with the recordings, and a reverse proxy needs a request body limit of at least the size. Meet does not start when either value is invalid. With end-to-end encryption a file grows by 32 bytes plus 16 per 64 KB (under 13 KB for 50 MB), so the limit of the proxy must exceed `MEET_FILE_MAX_SIZE_MB` by that much.

### Improved

#### Integration

- **Cross-origin access:** The server exposes `Content-Disposition` and `ETag` to other origins next to `RateLimit`, and the `<openvidu-meet>` element saves each recording it downloads under the name the server gives it.
- **Joining a meeting:** `meetingJoined` is emitted when the meeting shows, before the participant's camera and microphone are sent, and a device that cannot be sent is reported with `origin` `system`.
- **Command results:** Every command method of the `<openvidu-meet>` element returns a promise that always resolves with `{ success: true }` or `{ success: false, error: { code, message } }`, and `chatSendMessage` resolves with the message it sent. See the [embedded API][3.11-embedded].
- **Reserved name `meeting`:** `meeting` is refused as a `userId` and as a room member name, and a participant who asks to join with it in a room without end-to-end encryption gets the suffix a taken name gets (`meeting_1`).

#### UI

- **Live captions:** Captions roll up in a band sized for three lines instead of a fixed 250 px, left-aligned so text already shown keeps its place as words arrive; the sentences a participant says in a row share one caption under their name, and the band clears after 5 seconds without speech.
- **Joining a meeting:** The meeting and its participants show as soon as the connection is established, without waiting for the participant's camera and microphone to be sent; a device that cannot be sent turns off with a notice instead of stopping the entry.
- **Locked rooms:** A waiting screen duplicated into another tab takes over the wait when both reach the same server, and the original tab says the participant lost their place.
- **Meeting data:** The media server delivers the chat only to participants holding `chatRead`, the waiting list notices only to those holding `waitingParticipantAdmin` and the live captions only to those who turned them on, whatever a modified client sends; captions stay on after a full reconnection.

#### UI

- **Load time:** Meet downloads only the icons it shows instead of the whole Material Icons font, about 110 KB less on a first visit.

### Fixed

#### Integration

- **Meeting webhooks:** A room used again right after its meeting ended, or a meeting end reported before its start, could miss `meetingStarted` and `meetingEnded` and leave the room `active_meeting` after its meeting ended; both webhooks are now sent once for each meeting and the room leaves `active_meeting` when its meeting ends.
- **Participant names:** More than about 20 simultaneous joins with the same name answered some of them with 500, and a session replaced by a reconnection of the same participant freed the name the new session still used; every join now gets the smallest free numbered name and the reconnected session keeps its own. An anonymous participant with a name of about 240 characters or more could not join; the identity made from the name is now shortened.
- **Raise hand:** A room member token of another room could change the hand of a participant with its own identity, and a hand changed while the room could not be read was never reported; such a token now gets 403 and every applied change sends its `participantHandChanged` webhook.
- **Recordings:** With S3, deleting a recording answers an error when the storage refuses to delete its file, where before it answered that the recording was deleted and left the file there.

#### UI

- **Live captions:** The final text of a sentence could overwrite the next sentence of the same speaker, and a caption could appear right after captions were turned off; the final text of a sentence no longer overwrites the next one and nothing shows once captions are off.
- **Side panels:** A panel closed with Escape or by tapping outside it left its toolbar button marked as open; the button now shows the panel closed and opens it on the next press.

#### UI

- **Chat panel:** Says whether messages are saved, shows a notice among the messages when someone joins an encrypted meeting with a different key, and no longer jumps to new messages while a participant reads earlier ones.

### Fixed

#### UI

- **Chat:** A message sent right after a participant is granted `chatRead` is no longer lost before their chat appears.

## 3.10.0

This release adds live broadcasts, locked rooms with a waiting room, raise hand and reactions, and moves the meeting's
moderation, recording and role commands to the embedded API.

### Upgrade notes

- Meet does not start when `MEET_INITIAL_ADMIN_USER` or `MEET_INITIAL_ADMIN_PASSWORD` is shorter than 5 characters, or
  when `MEET_BLOB_STORAGE_MODE` is not `s3`, `gcs` or `abs` (3.9 took any other value as `s3`).
- Identified guest **access links** created before this release **are insecure and must be regenerated** via the console, or by deleting and re-adding the guest. The old link will stop working once regenerated.
  This process will be performed automatically starting with version 3.13.0.

### Breaking changes

**None.**

### Added

#### Integration

- **Live broadcasting:** Added support for streaming meetings to one or more RTMP destinations. Includes the new `broadcastControl` and `broadcastEdit` permissions. See the [Broadcasts API documentation][3.10-broadcasts].
- **Locked rooms:** Added support for restricting room access and managing participants through a waiting room. Configured via `access.lock`. See the [Room Access documentation][3.10-room-access].
- **Raise hand:** Added support for participants to raise and lower their hands through the API and embedded commands.
- **Reactions:** Added support for participants to send reactions during meetings.
- **Participant roles:** Added the `participantUpdateRole` command to promote or demote participants. See the [Participant Role documentation][3.10-participant-role-changed].
- **Recording controls:** Added embedded commands to start and stop recordings.
- **Language settings:** Added the `language` and `show-language-selector` embedded attributes.
- **Meeting information:** Extended `meetingGet` to include participant and waiting room information. User responses now include `isRootAdmin`.

#### UI

- **Live broadcasting:** Added broadcast configuration to the room wizard and live broadcast indicators during meetings.
- **Locked rooms:** Added waiting room screens and participant management indicators, along with room access configuration in the room wizard.
- **Participant interactions:** Added raise hand and reactions to the meeting interface.
- **Device setup:** Improved the device setup screen with microphone level indicators and separate controls for camera, microphone and background effects.
- **Room members:** Added a Regenerate link action to the Room Members tab that gives an identified guest a link of the current form, keeping their `memberId`.

#### Deployment

- **Live broadcasting:** Requires OpenVidu Egress to be enabled.
- **Azure Blob Storage:** Added support for managed identity authentication, allowing deployments to authenticate without configuring an account key.

### Improved

#### Integration

- **Participant information:** Extended participant-related APIs and events with additional information, including the participant `type` and the `leaveReason` attribute. See the [Participant API documentation][3.10-participant-list].
- **Permission dependencies:** Improved permission validation to ensure that related permissions, such as `chatRead` and `chatWrite`, are used consistently.
- **Recording management:** Enhanced `recordingList` to support filtering by multiple statuses. See the [Recording API documentation][3.10-recording-list].

#### UI

- **Meeting settings:** Reorganized settings into three tabs (Audio & video, Layout and General), with previews for camera and microphone changes.
- **Audio quality:** Improved microphone audio quality and screen-sharing audio capture.
- **Console lists:** Improved list navigation and usability, including key figures, persistent search and filters, URL-based state and more responsive loading.
- **Console overview:** Added room and recording statistics grouped by status, with automatic refresh.

### Fixed

#### Integration

- **Access security:** Fixed several issues affecting room access, guest links and authentication. Room member tokens are now invalidated when access rights or roles change, guest access links use independent secrets, and user tokens are revoked after logout or password changes.
- **API authorization:** Fixed access control issues affecting room and recording links, chat functionality and participant information. Sensitive resources and operations are now properly protected by server-side permission checks.
- **Room and participant management:** Fixed issues with room status changes, member permissions, moderation requests and participant removal during meetings.
- **Recording management:** Fixed issues affecting recording lifecycle events, playback and downloads, including failed recording processes and large or cancelled ZIP downloads. Improved access restrictions and bulk operation handling.
- **Meeting lifecycle and events:** Fixed inconsistencies in meeting and participant events, including incorrect timestamps and leave reasons, as well as duplicate events caused by concurrent operations.
- **API consistency:** Fixed incorrect HTTP status codes, access-related error responses, pagination filters and scope handling. Bulk recording operations are now limited to 100 items.
- **Embedded integration:** Fixed event listener registration, iframe communication, command handling, redirection and isolation issues in the `<openvidu-meet>` component.
- **Captions and encryption:** Fixed an issue that allowed live captions to be enabled in rooms using end-to-end encryption.
- **Configuration and validation:** Fixed issues with recording-only mode and invalid participant data.

#### UI

- **Meeting state:** Fixed issues where recording indicators, chat messages and room information could carry over between meetings in the same tab or embedded component.
- **Participant management:** Fixed issues with role and permission updates, participant reconnections and system notifications.
- **Meeting controls:** Fixed issues affecting microphone and recording controls, fullscreen menus and chat interactions.
- **Responsive layout:** Fixed toolbar, status rail and notification overflow issues on narrow screens and mobile devices.
- **Chat and captions:** Fixed issues with links, message sending and caption display when multiple speakers are present. Also prevented participants from impersonating system messages.
- **Recording permissions:** Fixed an issue that exposed playback and sharing actions to users without the required permissions.
- **Console:** Fixed issues with administrator protection, navigation, overview error handling, translations and API key information.

#### Deployment

- **Proxy configuration:** Fixed an issue where certain IPv4-mapped IPv6 subnet configurations could cause untrusted clients to be treated as trusted proxies.
- **Request handling:** Fixed a server stability issue caused by malformed compressed request bodies.
- **Azure storage:** Fixed playback, download and deletion of recordings stored in Azure Blob Storage, including recordings stored in subdirectories.
- **URL configuration:** Fixed access URL generation when using custom ports or base paths through `MEET_BASE_URL` and `MEET_BASE_PATH`.

## 3.9.0

This release deprecates the old permissions, commands and events, and adds a new set of them. The new and old names run alongside each other for compatibility **until 3.12.0**, when the old names are removed.

### Breaking changes

**None.**

### Deprecated

The names below still work in this release and are removed in **3.12.0**. Requests accept either
key set, and responses and webhooks carry both.

| Deprecated permission        | Replacement                                           |
| ---------------------------- | ----------------------------------------------------- |
| `canRecord`                  | `recordingControl`                                    |
| `canRetrieveRecordings`      | `recordingList`, `recordingPlay`, `recordingDownload` |
| `canDeleteRecordings`        | `recordingDelete`                                     |
| `canJoinMeeting`             | `meetingJoin`                                         |
| `canEndMeeting`              | `meetingEnd`                                          |
| `canMakeModerator`           | `participantPromote`                                  |
| `canKickParticipants`        | `participantKick`                                     |
| `canPublishAudio`            | `mediaPublishAudio`                                   |
| `canPublishVideo`            | `mediaPublishVideo`                                   |
| `canShareScreen`             | `mediaShareScreen`                                    |
| `canChangeVirtualBackground` | `mediaChangeVirtualBackground`                        |
| `canReadChat`                | `chatRead`                                            |
| `canWriteChat`               | `chatWrite`                                           |
| `canShareAccessLinks`        | `roomShareAccessLinks`                                |

| Deprecated        | Replacement              | Kind    |
| ----------------- | ------------------------ | ------- |
| `endMeeting`      | `meetingEnd`             | command |
| `leaveRoom`       | `meetingLeave`           | command |
| `kickParticipant` | `participantKick`        | command |
| `joined`          | `meetingJoined`          | event   |
| `left`            | `meetingLeft`            | event   |
| `closed`          | `embeddedCloseRequested` | event   |

Both command name sets are accepted. Every event is emitted under both names, so a listener
registered on both receives it twice.

### Added

#### Integration

- [Meetings API][3.9-meetings] under `/api/v1/meetings`: read a live meeting, end it, list and read its
  participants, and kick or promote them. It accepts API keys and room member tokens, and reading uses the new
  [`meetingRead`][3.9-permissions] permission.
- A member with the new [`participantMute`][3.9-permissions] permission, granted to the moderator role of
  rooms created from this release on (speakers need it granted explicitly), can mute a
  participant's microphone, camera or screen share, one at a time or everyone at once, over the meetings API
  ([`participantMute`][3.9-participant-mute], [`participantMuteAll`][3.9-participant-mute-all]) or with the
  embedded commands of the same names. A moderator cannot be muted, and muting everyone leaves the caller
  alone.
- Embedded commands `mediaToggleAudio`, `mediaToggleVideo` and `mediaToggleScreenShare` for the local
  participant's own media, reported by `mediaAudioStatusChanged`, `mediaVideoStatusChanged` and
  `mediaScreenShareStatusChanged`, carrying `{ active, origin }`.
- Participants arriving and leaving are reported as the webhooks [`participantJoined`][3.9-participant-joined]
  and [`participantLeft`][3.9-participant-left], the second carrying `leaveDate`, `durationSeconds` and
  `leaveReason`, and as embedded events of the same names for remote participants.
- Embedded attributes `participant-external-id` and `participant-metadata`, travelling as `externalId` and
  `metadata` in participant payloads.
- [Webhooks API][3.9-webhooks-api] under `/api/v1/webhooks`, replacing the single global webhook
  configuration. Each webhook carries its own event filter and room scope, and is managed with an API key or
  an administrator's token.
- [`GET /api/v1/recordings/{recordingId}/download`][3.9-download], permissioned through `recordingDownload`
  separately from `recordingPlay`.
- [Room configuration][3.9-room-config] `config.maxParticipants` (1 to 30) and `config.maxDurationMinutes` (1
  to 1440). Reaching the duration limit ends the meeting with `reason: max_duration_reached` on the
  [`meetingEnded`][3.9-meeting-ended] webhook and `reason: meeting_ended_by_duration_limit` on the embedded
  `meetingLeft` event.
- [Room configuration][3.9-room-config] `config.recording.autoStart`, at `when_first_participant_joins`,
  `when_second_participant_joins` or `when_moderator_joins`.
- [Room configuration][3.9-room-config] `config.initialAudioActive` and `config.initialVideoActive`,
  overridden per embed by the attributes `initial-audio-active` and `initial-video-active`.

#### UI

- A status rail above the meeting layout (elapsed meeting time, recording, duration countdown, encryption,
  hidden participants), and notices when a recording starts and stops.
- A participant who speaks while muted is told, and so is one whose microphone the operating system has
  muted rather than Meet.
- Media controls in the participants panel: the microphone, camera and screen share state of every
  participant, and per-device mute controls next to **Promote** and **Kick**.
- The meeting limits and the initial media state in the room wizard, and copyable room ids.

### Improved

#### Integration

- REST API requests validate through precompiled schemas, reducing response times.

#### UI

- Screen shares can be zoomed with two fingers on touch devices.
- Meeting layout performance improvements.
- Device permissions are requested in a single prompt.
- The floating or docked choice for the local video tile is remembered per browser.

#### Deployment

- Rate limits for token issuance, API requests and static assets were raised.
- `MEET_INITIAL_ADMIN_USER`, `MEET_INITIAL_API_KEY` and `MEET_INITIAL_WEBHOOK_URL` seed their item on every start while the deployment has none, instead of on the first start only.
- The `openvidu/openvidu-meet` Docker image is 41% smaller and no longer contains pnpm, bash or `meet.sh`.

### Fixed

#### Integration

- A participant could grant themselves moderator permissions by modifying their own role and identity data. Roles and permissions are decided by the server alone.
- `chatWrite` permission was enforced in the interface only. It is enforced at the media server, at join time and when permissions change mid-meeting.
- Revoking a member's media permissions mid-meeting did not reach the media server, so the participant kept publishing.
- Ended meetings could stay marked as running, which blocked duration limits and room configuration changes from taking effect.
- A stale reconnect could reopen a closed room.
- A recording's [`startDate`][3.9-recording] was the moment the recording was requested, not the moment it started recording media.
- [`POST /recordings`][3.9-start-recording] waited 20 seconds until the meeting has participants publishing media. Now there is no timeout.
- Deleting a recording could fail on an error payload with missing fields.
- Re-entering a meeting in the same web component instance wiped or froze the entry attributes.
- A room's `autoDeletionDate` could be set so far in the future that it was never honored, leaving the room stuck forever. It now has an upper limit.
- `DELETE /rooms` reset the connection instead of answering when `roomIds` grew large enough to exceed the runtime's header size limit. Now roomIds are limited to 100
- [`POST /rooms`][3.9-create-room] failed when `roomName` was empty. Now, default value `Room` is used when `roomName` is empty, blank or `null`.

#### UI

- The local video disappeared from the layout when the last remote participant left.
- The first meeting a browser opened saved its layout and number of visible participants as the participant's choice. They are saved only when the participant changes them in the settings panel.
- A virtual background or blur froze for other participants when the sending window was minimized or covered, in Firefox and Safari.
- Abandoned wizard state leaked into the next room, and a failed save reset the form.

#### Deployment

- Unanswered webhooks caused active connections to grow continuously. Every webhook is answered.
- The `openvidu/openvidu-meet` Docker image resolved its dependencies anew on every build instead of installing the versions in the lockfile. It now installs the locked versions.

[3.11-room-config]: https://openvidu.io/3.11/meet/embedded/reference/api.html#/schemas/MeetRoomConfig
[3.11-chat-send]: https://openvidu.io/3.11/meet/embedded/reference/api.html#/operations/chatSendMessage
[3.11-embedded]: https://openvidu.io/3.11/meet/embedded/reference/webcomponent.html
[3.11-file-download]: https://openvidu.io/3.11/meet/embedded/reference/api.html#/operations/fileDownload
[3.10-participant-list]: https://openvidu.io/3.10/meet/embedded/reference/api.html#/operations/participantList
[3.10-participant-role-changed]: https://openvidu.io/3.10/meet/embedded/reference/api.html#/webhooks/participantRoleChangedWebhook
[3.9-api]: https://openvidu.io/3.9/meet/embedded/reference/api.html
[3.9-meetings]: https://openvidu.io/3.9/meet/embedded/reference/api.html#/operations/meetingGet
[3.9-webhooks-api]: https://openvidu.io/3.9/meet/embedded/reference/api.html#/operations/webhookList
[3.9-participant-joined]: https://openvidu.io/3.9/meet/embedded/reference/api.html#/webhooks/participantJoinedWebhook
[3.9-participant-left]: https://openvidu.io/3.9/meet/embedded/reference/api.html#/webhooks/participantLeftWebhook
[3.9-meeting-ended]: https://openvidu.io/3.9/meet/embedded/reference/api.html#/webhooks/meetingEndedWebhook
[3.9-participant-mute]: https://openvidu.io/3.9/meet/embedded/reference/api.html#/operations/participantMute
[3.9-participant-mute-all]: https://openvidu.io/3.9/meet/embedded/reference/api.html#/operations/participantMuteAll
[3.9-download]: https://openvidu.io/3.9/meet/embedded/reference/api.html#/operations/downloadRecording
[3.9-room-config]: https://openvidu.io/3.9/meet/embedded/reference/api.html#/schemas/MeetRoomConfig
[3.9-permissions]: https://openvidu.io/3.9/meet/embedded/reference/api.html#/schemas/MeetPermissions
[3.9-recording]: https://openvidu.io/3.9/meet/embedded/reference/api.html#/schemas/MeetRecording
[3.9-create-room]: https://openvidu.io/3.9/meet/embedded/reference/api.html#/operations/createRoom
[3.9-start-recording]: https://openvidu.io/3.9/meet/embedded/reference/api.html#/operations/startRecording
[3.9-recording-ended]: https://openvidu.io/3.9/meet/embedded/reference/api.html#/webhooks/recordingEndedWebhook
[3.10-broadcasts]: https://openvidu.io/3.10/meet/embedded/reference/api.html#/operations/broadcastStart
[3.10-permissions]: https://openvidu.io/3.10/meet/embedded/reference/api.html#/schemas/MeetPermissions
[3.10-room-config]: https://openvidu.io/3.10/meet/embedded/reference/api.html#/schemas/MeetRoomConfig
[3.10-room-access]: https://openvidu.io/3.10/meet/embedded/reference/api.html#/schemas/MeetRoomAccess
[3.10-meetings]: https://openvidu.io/3.10/meet/embedded/reference/api.html#/operations/meetingGet
[3.10-waiting-participant-list]: https://openvidu.io/3.10/meet/embedded/reference/api.html#/operations/waitingParticipantList
[3.10-recording-bulk-delete]: https://openvidu.io/3.10/meet/embedded/reference/api.html#/operations/recordingBulkDelete
[3.10-recording-bulk-download]: https://openvidu.io/3.10/meet/embedded/reference/api.html#/operations/recordingBulkDownload
[3.10-recording-get-url]: https://openvidu.io/3.10/meet/embedded/reference/api.html#/operations/recordingGetUrl
[3.10-recording-list]: https://openvidu.io/3.10/meet/embedded/reference/api.html#/operations/recordingList
[3.10-room-get]: https://openvidu.io/3.10/meet/embedded/reference/api.html#/operations/roomGet
[3.10-room-list]: https://openvidu.io/3.10/meet/embedded/reference/api.html#/operations/roomList
[3.10-room-update-status]: https://openvidu.io/3.10/meet/embedded/reference/api.html#/operations/roomUpdateStatus
[3.10-user-list]: https://openvidu.io/3.10/meet/embedded/reference/api.html#/operations/userList
