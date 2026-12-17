# Tasks

Starts from a base with the moderators chat (openvidu-meet pull requests 330 and 333). Its end-to-end tests with a
modified client need OpenVidu/openvidu-livekit pull request 42 in `openvidu/openvidu-server:main`; until then they are
reported as not run.

## 1. Typings (main session)

- [x] 1.1 `fileShare` in `MeetRoomMemberPermissions`, its default in older data and the token fields; `MeetFileConfig` and `config.file` (database and request); `MeetChatFile` and the optional `files` of `MeetChatMessage`; `fileIds` in `MeetChatSaveRequest`; `meet.files` in `MeetChatStreamAttribute`; the internal requests of design D2 and the limits response; with TSDoc and unit tests. `./meet.sh build-typings` and `./meet.sh verify` pass

## 2. Backend: storage, configuration and contract

- [x] 2.1 `StorageProvider.putObject` in the three providers (design D3) and `buildFileKey`; unit tests of each provider, with a stream that is cut and, in S3, the encryption parameters
- [x] 2.2 `MEET_FILE_MAX_SIZE_MB` and `MEET_FILE_ALLOWED_TYPES` in `environment.ts`, printed at startup, and `GET /internal-api/v1/config/files`; `environment.test.ts` covers the scenarios of "File limits of the deployment"
- [x] 2.3 `fileShare` and `config.file`: role defaults, zod, Mongoose, the room and member migrations with their `MIGRATION_REV` (design D9), OpenAPI and its examples; the permission, migration, room config and create-room suites cover the modified scenarios of `permissions` and `room-config`, and that encryption leaves `file.enabled` alone

## 3. Backend: files

- [x] 3.1 `MeetFile` schema, repository and indexes; table of types (design D4) with a test per extension, a renamed program and a UTF-16 text
- [x] 3.2 Upload and discard (design D3), `server.requestTimeout`, internal OpenAPI, with a discard accepted from who has just lost `fileShare` or `chatWrite`; new `tests/integration/api/rooms/files.test.ts`: the scenarios of "Accepted files" and "Uploads are checked by the server" (server side), a cut upload that leaves nothing and a server that stays up.
- [x] 3.3 `POST /send`, `fileIds` in `chat.save`, `files` in the stored message, the history and the webhooks, chat message migration v4 to v5 (design D5); `files.test.ts` and `chat-saver.test.ts`: "Another participant's file", "Client that lies about a file", "Webhook for a message with only files", a resent message, a blank one without files, and a sending repeated after one of its files was deleted
- [x] 3.4 `fileDownload` and the media response shared with recordings (design D6), public OpenAPI; `files.test.ts`: every scenario of "Downloading a file" but those of the interface; and a name with quotes, accents and emoji; the recording media suites pass unchanged, and `sendRecordingStream` and `getStoredMedia`, which the package exports, keep their names and signatures, or `./meet.sh verify` runs with meet-pro cloned
- [x] 3.5 Deletion with the message, the room and the meeting, and the scheduled task (design D7 and D8); integration tests of the scenarios of "Deleting a message deletes its files" and "How long files are kept", with a deletion that arrives before its message with only files, with the storage failing, with two replicas and with one that stops between each pair of steps of design D7

## 4. Frontend: meeting

- [x] 4.1 Service of the file requests with progress, the limits and the shared download taken from recordings; Karma specs
- [x] 4.2 First, a check in the browser that a text stream of zero bytes arrives (design D5). `ChatService`: files in the draft of each chat, the `messageId` of the draft, the count of unsent files of both drafts, sending, `meet.files` with its size test, receiving, history, deletion in a chat that is not saved, loss of permission; `showFileSharing` among the meeting's features; Karma specs
- [x] 4.3 The input: button, paste, drop, progress, errors, Retry and Remove, limits named, send button; the notice of a chat that is not saved; icons and texts in the 10 languages; Karma specs
- [x] 4.4 The card of a message and its download, "This file is no longer available", the text that stands for a message in the list, the quotes and "Replying to", and the menu without Copy; Karma specs
- [x] 4.5 `files` in `chatMessageReceived` and `chatMessageUpdated` and none once deleted (`toEmbeddedChatMessage`, `storedChatMessageOf`), with the embedded API contract test; the testapp shows them

## 5. Frontend: console

- [x] 5.1 "Share files" in the Meeting step with its encryption warning, and `fileShare` in the Room Access step and the member form, with their dependencies and texts in the 10 languages; Karma specs and `e2e/console/room-wizard.test.ts`

## 6. End-to-end

- [x] 6.1 New `e2e/chat-files.test.ts`, added to `scripts/dev/test-areas.mjs` with the `chat-files` capability and its source paths: the interface scenarios of `chat-files`, with two participants, a moderator, a late joiner and a room that does not save
- [x] 6.2 `e2ee.test.ts`: "Encrypted meeting"; `webcomponent/tests/e2e/events.test.ts`: "Embedded event in a room that does not save", and a download from a host on another origin
- [x] 6.3 Measure on the local deployment how many uploads and downloads of 50 MB at once a replica holds, for the performance slide of the deck (`f4-rendimiento`)

## 7. Release surfaces

- [x] 7.1 `CHANGELOG.md`, 3.11.0: one line in Integration (`files` in the messages, `text` empty when there is none, `fileDownload`, `config.file.enabled`, `fileShare`, off in rooms that existed), one in UI and one in Deployment (the two variables)
- [x] 7.2 openvidu.io (`next`) `docs/meet/features/meetings/chat.md`: sharing files, limits and how long they last
- [x] 7.3 openvidu.io `docs/meet/features/meetings/configuration.md`: the room setting
- [x] 7.4 openvidu.io `docs/meet/features/meetings/e2e-encryption.md`: not available yet with encryption
- [x] 7.5 openvidu.io `docs/meet/features/rooms/access.md`: `fileShare`
- [x] 7.6 openvidu.io `docs/meet/embedded/reference/webhooks.md`: `files` and the empty `text`
- [x] 7.7 openvidu.io `docs/docs/self-hosting/configuration/reference.md`: the two variables, the storage they use and the body limit of a proxy
- [x] 7.8 openvidu.io: regenerate the embedded API reference (`./meet.sh build-webcomponent-doc`) and the REST API reference (`./meet.sh build-rest-api-doc`)
- [x] 7.9 `## Purpose` of `room-config` (`file` belongs to `chat-files`), `meeting-chat` and `deployment` (the new page and variables)

## Workflow follow-up

- `./meet.sh verify`, `refactorer`, the tests of `./meet.sh affected`, `change-reviewer`.
- `/opsx:archive` inside the pull request, then `./meet.sh verify --only openspec --all`.
