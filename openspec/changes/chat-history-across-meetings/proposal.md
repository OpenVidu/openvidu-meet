# Proposal

## Decisions

Second change of phase 1 of the chat roadmap, split off from `chat-history` (see its proposal). The product record is
the review deck "Chat · Fases 1 a 5"; the rest are the user's answers in the sessions named below.

- This change goes in the same branch and pull request as `chat-history` (`feat/chat-history`, #287): a phase is built
  on one branch and merged as one pull request, whatever OpenSpec changes it holds: the user, 2026-11-30.
- A room setting `config.chat.history` answers "People who join the meeting see" with `none` (no earlier messages),
  `current_meeting` (what was said in the current meeting) or `all_meetings` (also earlier meetings), in snake_case like
  the other room config values; the question is disabled while saving is off; labels say what the participant notices:
  the user, 2026-11-26. The three answers stay: the user, 2026-11-30.
- The `none` answer reads "No earlier messages" ("Ningún mensaje anterior") with a help line saying it behaves as
  without saving, since the user found "Only new messages" confusing:
  the user, 2026-11-30.
- Without saving, the question is disabled and nothing is shown, whatever its value: the user, 2026-11-30.
- `none` with saving on: a participant who joins or reloads sees nothing sent before they joined, neither
  other participants' messages nor their own; no unconfirmed message is sent to them either. Messages are still
  stored: the user, 2026-11-30. The chat then behaves exactly as on `main` today: the browser never asks for the
  history, so what is sent during a connection loss or before a `chatRead` grant is not recovered either: the user,
  2026-11-30 (replacing their earlier answer of the same day that it would be recovered).
- New rooms default to `current_meeting`: the user, 2026-11-26.
- `chat.history` is exposed like `chat.persist`: a field of the room config in the REST API and in the webhooks that
  carry it, additive; a change applies from the next meeting, since a meeting keeps the config it started with; existing
  rooms are migrated with `current_meeting`, so turning saving on gives them the default: the user, 2026-11-30.
- With `all_meetings` each meeting's messages are preceded by a centered date chip in the style of WhatsApp, one per
  meeting, with the meeting's start date; two meetings on the same day add the start time to tell them apart; the
  current meeting has its chip when earlier meetings are shown above it: the user, 2026-11-30.
- A removed member's messages are always kept and shown with their name and a "Former member" label (D1.5, D1.6), and
  the label also applies to a deleted user account: the user, 2026-11-25 and 2026-11-26. "Former member" marks a sender
  who no longer has access to the room: an identified guest whose room member was removed, a deleted user account, and
  a user who is no longer a member of the room; never an administrator or the room's owner while their account exists;
  anonymous senders keep "Anonymous": the user, 2026-11-30. A user who is not a member but enters through the room's
  user access is not a former member while that access is on: the user, 2026-11-30.
- "Former member" is worked out by the server when it serves the history; stored messages are never rewritten: the user,
  2026-11-26.
- Members see their own messages as their own when they come back (deck, slide `autoria`, 2026-11-21).
- A room that saves but does not show earlier meetings still stores them (D1.2); the history setting changes only in the
  room configuration, never from inside the meeting (D1.9): the user, 2026-11-26.
- The history is loaded 20 messages at a time, earlier ones on scrolling up (D1.3): the user, 2026-11-26.

## Assumptions

- With `all_meetings`, scrolling up keeps loading 20 at a time across meetings until the room's first saved message.
- The chip reads "Today" or "Yesterday" for those days and otherwise the date in the interface language (for example
  "11 Nov", with the year when it is not the current one); the start time is added in the interface's time format.
- A user's own messages in earlier meetings are recognized by identity, which for users and identified guests is their
  `memberId` or `userId` in every meeting; an anonymous participant's messages of earlier meetings are never shown as
  their own (their identity changes on each join).
- `chat.history` keeps its value while saving or chat is off, as `chat.persist` keeps its value while chat is off.
- The typings enum is `MeetChatHistory`; the internal history response marks a former member with
  `participant.formerMember: true` (the internal API carries no compatibility promise).
- English labels: "People who join the meeting see", "No earlier messages" (with the help line "As without saving: only what is written while they are in the meeting; reloading clears it"), "What was said in this meeting", "Also earlier
  meetings", "Former member", "Today", "Yesterday".

## Why

`chat-history` keeps every meeting's chat but shows only the current one, so a room that meets every week loses its
thread from one meeting to the next, and a room manager cannot choose what someone who joins sees. Rooms are durable;
their conversation should be readable across meetings when the room wants it.

## What Changes

- New room setting `config.chat.history` (`none`, `current_meeting`, `all_meetings`), in the REST API and the wizard's
  Meeting step as the question "People who join the meeting see", nested under "Save the room's chat" and disabled while
  saving is off. Existing rooms are migrated with `current_meeting`.
- `none`: the chat behaves as without saving: whoever joins or reloads sees nothing sent before, nothing missed during a
  connection loss is recovered, and no unconfirmed message is sent to them.
- `all_meetings`: the history continues into earlier meetings as the participant scrolls up, each meeting under its date
  chip.
- Messages of a sender who no longer has access to the room are labelled "Former member".

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `meeting-chat`: what a participant who joins sees per `chat.history`, paging across meetings, the meeting chips, the
  "Former member" label, unconfirmed messages for newcomers under `none`, and the wizard question. It modifies
  requirements `chat-history` adds, so `chat-history` is archived first.
- `room-config`: the default of `chat.history` in a new room and in a partial `chat` object.

## Impact

- **REST API**: `config.chat.history` is added to the room config (`roomCreate`, `roomUpdateConfig`, `roomGetConfig`),
  additively. The internal history operation serves earlier meetings and marks former members.
- **Webhooks**: `chat.history` appears, additively, in the room config `meetingStarted` and `meetingEnded` carry.
- **Embedded API**: none.
- **Typings** (additive): `MeetChatConfig.history` and its enum.
- **Meeting UI**: the chat panel follows `chat.history`, shows the meeting chips and the "Former member" label.
- **Console UI**: the wizard's Meeting step gains the question, nested under the saving toggle.
- **Persisted data**: the room migration adds `chat.history`.
- **openvidu.io** (`next`): `docs/meet/features/meetings/configuration.md` (the history setting) and
  `docs/meet/features/rooms/management.md` (messages of removed members).
