# Tasks

Third change of chat phase 3, on top of `moderators-chat`. No typings or backend group: no contract, permission or
persisted field changes.

## 1. Frontend

- [x] 1.1 `ChatTopicKind.TYPING`, its body and its handler in `meeting-events.service.ts`; the topic test already covers the prefix of each kind
- [x] 1.2 Receiving side in `ChatChannelState` and `ChatService`: who is typing in each chat, the 6 second expiry, and its end on `false`, on a message of that participant in that chat, once they left and on a disconnection; unit tests with the clock moved
- [x] 1.3 Sending side: start, renewal by a timer every 2.5 seconds, end on an empty or blank input, on closing the chat or the mention notice, on starting an edit and after 5 seconds without typing, the timers stopped before a message goes out, nothing while editing, nothing from a restored draft, nothing without `chatWrite`; unit tests with the clock moved, pauses of 4 seconds included
- [x] 1.4 The notice above the input of the conversation, outside the `canWrite()` block, in a line of its own with its height reserved and its text cut with an ellipsis, and in the row of the list of chats in place of the last message; texts in every locale file of the meeting bundle; the input of the conversation and the reply field of the mention notice (`shared/components/notifications`, which has to report its changes and its closing) call the sending side; no live region on the notice; component tests of one, two and three people
- [x] 1.5 End-to-end tests: in `chat.test.ts`, one person typing seen by another, sending, emptying the input, 5 seconds without typing, closing the chat, starting an edit, a read-only participant, joining while someone types, typing in a mention notice and closing it; in `moderators-chat.test.ts`, a moderator typing in the moderators chat seen by another moderator in the conversation and in the list, and not by a speaker; in `e2ee.test.ts`, the scenario "Encrypted meeting" with two moderators and a speaker

## 2. Release surfaces

- [x] 2.1 `CHANGELOG.md`, unreleased release: Added › UI, one line with the chat
- [x] 2.2 openvidu.io `next`, `docs/meet/features/meetings/chat.md`: one sentence in "Writing messages" (the page is new on `next`, not in `main` yet)
- [x] 2.3 When archiving, add "see who is typing" to the summary of the `meeting-chat` Purpose, and `docs/meet/features/meetings/chat.md` to the pages it names

## Workflow

- `./meet.sh verify`, then `refactorer`, then the tests `./meet.sh affected` lists, then `change-reviewer`.
- `/opsx:archive` inside the same pull request, before merging, and `./meet.sh verify --only openspec --all` afterwards.
