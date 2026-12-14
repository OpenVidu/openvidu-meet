# Tasks

Second of the three developer experience changes of chat phase 2, independent of the other two. The tasks follow the
decisions of the proposal, taken by the user on 2026-12-14.

## 1. Typings (main session)

- [x] 1.1 TSDoc of `MeetChatMessage.sendDate`, `editDate` and `deleteDate`: the sender's text stream date, bounded
- [x] 1.2 Internal: `MeetChatSaveRequest.sendDate`, `MeetChatEditChange.editDate?`, `MeetChatDeleteChange.deleteDate?` and `MeetChatStreamAttribute.SEND_DATE = 'meet.sendDate'`; `storedDate` in the database typing

## 2. Backend

- [x] 2.1 `storedDate` in `chat-message.schema.ts` (not in `toDomain`), schema version 3 with the migration and a refreshed `MIGRATION_REV`; unit test of the transform and the migration integration test for a version-2 document
- [x] 2.2 Repository: bounded `sendDate`, `editDate` and `deleteDate`; order, page tokens and indexes on `storedDate`; the save handler passes the request's date; unit tests of the bound
- [x] 2.3 OpenAPI: the description of the three dates in the public chat message schema and the four chat webhooks
- [x] 2.4 Integration tests on a `./meet.sh stack`: "The same date everywhere" (webhook and history), "Sender's clock ahead", "Sender's clock behind the meeting's start", "History order with a clock behind", "Date of an edit" (webhook), "System message", "Two replicas"

## 3. Frontend

- [x] 3.1 `ChatService`: one date stamped when sending, carried in `meet.sendDate` and the change fields on every stream and read from them when receiving (header `timestamp` as fallback); `addSystemMessage` uses the signal's `sendDate`; the request on the saving connection carries the date; one bounding function with `serverTimeSkewMs()`; Karma specs for the bound and for each date source
- [x] 3.2 E2E (`spa`, chat spec): "No participant sees `hello` dated in the future" with a clock moved ahead through Playwright's clock in the sender's page
- [x] 3.3 E2E (`webcomponent`): "The same date everywhere" (two hosts), "Date of an edit" (event), "Message delivered again to a participant who joins", "System message" (event); the date kept on redelivery is proven by the Karma `message dates` spec, the e2e only proves the joiner's clock is not used

## 4. Release surfaces

- [x] 4.1 `CHANGELOG.md`: none of its own; the unreleased chat entries are reworded where they say which time a date is
- [x] 4.2 openvidu.io `next`: regenerate the embedded reference (`./meet.sh build-webcomponent-doc <openvidu.io>/shared/meet`) and the REST reference (`./meet.sh build-rest-api-doc <openvidu.io>/docs/meet/embedded/reference/api.html`)
- [x] 4.3 openvidu.io `next`: the message dates in the chat section of `docs/meet/features/meetings/configuration.md`
