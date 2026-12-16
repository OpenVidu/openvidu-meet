# Tasks

Third of the three developer experience changes of chat phase 2, after `chat-command-results` is archived. The tasks
follow the decisions of the proposal, taken by the user on 2026-12-14.

## 1. Typings (main session)

- [x] 1.1 Remove `mentions` from the `CHAT_SEND_MESSAGE` and `CHAT_EDIT_MESSAGE` payloads; TSDoc of both commands with the `@participantIdentity` rule, `@meeting`, the limits and the edit's kept mentions
- [x] 1.2 Update the embedded API contract test (nothing to change: it asserts names and codes at runtime, never payload fields)

## 2. Backend

- [x] 2.1 `ParticipantNameService.reserveUniqueName`: `meeting`, in any case, counts as taken in a room without end-to-end encryption; unit test for both kinds of room, and integration test "Reserved name" on a `./meet.sh stack`
- [x] 2.2 `UserOptionsSchema` refuses `userId` `meeting`; `RoomMemberOptionsSchema` refuses `name` `meeting` in any case; integration tests "Reserved user ID", "Existing account with the reserved ID" and the members' "Reserved name"; OpenAPI descriptions of `userId` and `name`

## 3. Frontend

- [x] 3.1 `writeMentions(text, readers)` with Karma specs for each scenario of "Mentions written in the text" (identity, `@meeting`, nobody in the meeting, no `chatRead`, own identity, `@Name`, twice, punctuation after the identity) and for "Mentions too large"
- [x] 3.2 `chatSendMessage` and `chatEditMessage` through `writeMentions`, the limits on the written text, the kept mentions of an edit; `iframe-bridge.service.ts` stops passing `mentions` for `chatEditMessage` (`:324-333`); Karma specs
- [x] 3.3 Console: `meeting` refused in the create user and add member forms, with its text in every locale of their bundles; Karma specs
- [x] 3.4 Testapp: drop the mentions field of its chat controls
- [x] 3.5 E2E (`webcomponent`): "Host mentions a participant", "Host mentions the meeting", "Malformed mentions", "Host replaces the mentions", "Mentions left out", "Identity of nobody in the meeting", "Too long once written as names"
- [x] 3.6 E2E (`spa`): a participant joining as "Meeting" is shown as "Meeting_1"
- [x] 3.7 E2E (`console`): the create user and add member forms refuse `meeting`

## 4. Release surfaces

- [x] 4.1 `CHANGELOG.md`: the unreleased "Chat mentions" entry says the commands take `@participantIdentity` in the text; one line under 3.11.0 Integration, "Improved": `meeting` is refused as a `userId` and a member name and suffixed as a join name in rooms without end-to-end encryption
- [x] 4.2 openvidu.io `next`: regenerate the embedded reference and the REST reference
- [x] 4.3 openvidu.io `next`: the mentions and embedded chat sections of `docs/meet/features/meetings/configuration.md`
- [x] 4.4 openvidu.io `next`: the `userId` rules in `docs/meet/features/users/management.md` and `docs/meet/embedded/tutorials/access/users.md`
