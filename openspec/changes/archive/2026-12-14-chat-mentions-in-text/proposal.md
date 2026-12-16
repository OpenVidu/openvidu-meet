# Proposal

## Decisions

Third of three changes that close the developer experience questions of chat phase 2. It modifies `chatSendMessage`
and `chatEditMessage` as `chat-command-results` leaves them, so that change is archived first; `chat-sender-date` is
independent.

The product record is the definition deck "Chat · Fases 1 a 5" (https://claude.ai/artifact/8ByHiR1SemS4M2sWGWdCC4).

From the deck (the user, 2026-12-14):

- A host mentions someone by writing `@` and their `participantIdentity` in the text; `chatSendMessage` and
  `chatEditMessage` have no `mentions` field. The mention ends at the first character an identity cannot hold, and an
  identity of nobody in the meeting stays as text: slide `f2-dx-menciones` (18 of 20).
- Meet writes each mention as `@` and the participant's name when it sends the message, so readers get `@Name` and the
  resolved `mentions` list: slide `f2-dx-menciones` (18 of 20).
- An edit reads the new text: it mentions the new `@identity`s and keeps the earlier mentions whose `@Name` the text
  still holds. `@meeting` mentions the whole meeting: slide `f2-dx-menciones-2` (19 of 20).
- `meeting` is a reserved word, in any case: no participant joins with that name, and no `userId` or member name is
  `meeting`: slide `f2-dx-menciones-2` (19 of 20), and the user's answers of 2026-12-14 in this session ("ningún
  participante puede unirse a la reunión con su name meeting", then "Sí, también" for the `userId` and the member name).

Round 1 (the user, 2026-12-14, accepting every recommended option):

- 1a. The developer experience decisions are three changes, each its own pull request.
- 7a. A participant who asks to join as `meeting` gets the suffix a taken name gets (`meeting_1`); creating a user with
  `userId` `meeting` or a member named `meeting` is refused with `422`; records that already have it stay, and their
  name gets the suffix when they join.
- 8a. An `@identity` mentions only a participant in the meeting holding `chatRead`, the ones the chat input's `@` list
  offers; any other identity, someone who left included, stays as text.

Round 2 (the user, 2026-12-14, accepting the recommended option, after the first spec review):

- 2.4a. `meeting` is reserved as a join name only in rooms without end-to-end encryption, whose names the server reads,
  as name uniqueness already works for encrypted names.

During the implementation (the user, 2026-12-14, accepting the recommended option):

- An `@` mentions only when no letter, digit or `_` comes right before it, as the chat input requires of a mention, so
  an address such as `info@meeting.com` stays as text.

## Assumptions

- `@meeting` is lowercase, like every identity; `@Meeting` stays as text.
- The 500-character limit applies to the text once its mentions are written as names, which is what is sent and stored;
  a longer one fails with `invalid_parameters`.
- A text that mentions more than 50 participants fails with `invalid_parameters`, the limit the mentions list already has.
- A `mentions` field still passed by a host built against a 3.11.0 development build is ignored.
- Only the commands read identities in the text: a person typing in the chat input mentions through the `@` list, as
  today.
- The console's create user and add member forms refuse `meeting` as they refuse other invalid values, before calling
  the server.

## Why

A host that mentions someone today must write `@Name` in the text and repeat it in a `mentions` list; a text with `@`
and no list mentions nobody, and the list has to hold names exactly as the meeting assigned them. Writing the
participant's identity, which the host already has from `participantJoined` and whose characters cannot be confused
with the rest of the text, makes the text alone enough. `@meeting` has to stay unambiguous, so nobody may be named
`meeting`. The chat commands are unreleased (3.11.0), so the field can still go.

## What Changes

- `chatSendMessage` and `chatEditMessage` lose `mentions`: the text names who it mentions with `@participantIdentity`,
  and Meet writes `@Name` and builds `mentions` for every reader. **BREAKING** only against 3.11.0 development builds.
- An edit through the command keeps the mentions whose `@Name` stays and adds the identities it names.
- `meeting` is reserved: as a join name it gets a suffix, as a new `userId` or member name it is refused with `422`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `meeting-chat`: new requirement "Mentions written in the text"; `chatSendMessage`, `chatEditMessage` and "What a
  message's mentions carry" follow it.
- `meetings`: "Unique participant names" counts `meeting` as always in use.
- `users`: "User account validation" refuses `userId` `meeting`.
- `room-members`: "Adding a member" refuses `name` `meeting`.

## Impact

- **Embedded API**: `mentions` leaves the payloads of `chatSendMessage` and `chatEditMessage` before their first release;
  the events keep `mentions`. The embedded API contract test and the commands reference change.
- **REST API**: `userCreate` and `roomAddMember` answer `422` to `meeting`, a new refusal of an existing validation
  error; the OpenAPI descriptions of `userId` and `name` say so.
- **Webhooks**: none.
- **Meeting UI**: a participant who asks for the name `meeting` is shown as `meeting_1`.
- **Console UI**: the create user and add member forms refuse `meeting`.
- **Deployment configuration, permissions, persisted data**: none; existing records are left as they are.
- **PRO**: no new seam; PRO's own user or member creation goes through the same schemas.
- **openvidu.io** (`next`): the mentions and embedded chat sections of `docs/meet/features/meetings/configuration.md`,
  the regenerated commands reference (`shared/meet/webcomponent/commands.md`) and REST reference, and the pages that list
  the rules of a `userId` (`docs/meet/features/users/management.md`, `docs/meet/embedded/tutorials/access/users.md`).
