# Design

## Context

- `EmbeddedCommandService.chatSendMessage` checks the text, the channel and `replyTo`, writes the mentions and calls
  `ChatService.sendMessage`, which goes through the private `send(channel, text, files, messageId, replyTo, mentions)`
  that `sendDraft` also uses with the files a draft uploaded. The iframe bridge passes `payload` to the same method; the
  webcomponent calls it in its own realm.
- Uploading a file is `ChatFilesService.upload`, its preview `ChatFilePreviewService.make` and
  `ChatFilesService.uploadPreview`, discarding one `ChatFilesService.discard`; the limits come from
  `ChatFilesService.limits()`. `ChatService.attachFiles` checks size, type and emptiness against them before uploading.
- `fileDownload` is `GET /api/v1/rooms/{roomId}/files/{fileId}` with `withAuth(roomMemberTokenValidator)`, `chatRead`,
  and `FileService` checking the meeting, the channel and the history.

See proposal.md for the decisions.

## Goals / Non-Goals

**Goals:** the command sends files through the path the input uses, without touching the draft; the API key downloads
from the integrator's backend.

**Non-Goals:** a public list of files, files in the REST `chatSendMessage`, previews for integrators (round 2); user
access tokens on `fileDownload` (round 5).

## Decisions

### D1. Typings

`EmbeddedCommandPayloadFor<CHAT_SEND_MESSAGE>` becomes `{ text?: string; channel?: MeetChatChannel; replyTo?: {
messageId: string }; files?: File[] }`. The TSDoc of `CHAT_SEND_MESSAGE` and of the payload names the new failures
(round 5, answers 3 and 4) and says that the promise waits for the uploads. `File` is a DOM type the typings already
compile with (`lib` includes `dom`); a host in Node never builds this payload.

### D2. The command

`EmbeddedCommandService.chatSendMessage`, in this order, each failure through `reject` as today:

1. Text optional; neither a non-blank text nor a file is `invalid_parameters`.
2. After the `chatWrite` check of `run`, `files`, when present, must be an array of at most `MEET_CHAT_MAX_FILES` entries
   that are `File` (`instanceof File`:
   the webcomponent shares the host's realm, and `postMessage` builds the copies in Meet's). Otherwise
   `invalid_parameters`.
3. The checks of today (channel, mentions, chat usable, `replyTo`), then with files: `permission_denied` without
   `fileShare`, then `not_available` when the room has files off.
4. Size, type and emptiness against `ChatFilesService.limits()`, by the same function `attachFiles` uses, moved out of
   it so both share it: any refusal is `invalid_parameters`, before an upload.
5. `ChatService.sendFiles(channel, text, files, replyTo, mentions)`, new and public: it makes a `messageId`, uploads the
   files one after the other with their previews (a preview that fails does not hold the message back, as in the input),
   and calls `send` with them. When an upload or the send fails it discards what it uploaded and throws; the command
   maps `413` and `415` to `invalid_parameters`, `403` to `permission_denied`, and anything else (`409`, `503`, a
   network error) to `failed`. When the limits cannot be read, the command fails with `failed` before uploading. In an encrypted meeting the browser refuses the content before encrypting (`chat-file-encryption` D4), and that refusal maps to `invalid_parameters`, as a `415` does.

The draft of the chat is never read nor written, so the input keeps its text and files. The 10 unsent files of a
participant are counted by the server over both drafts and the command's uploads, which is why the command's `409` is
`failed` and the input is untouched.

In an encrypted meeting `sendFiles` takes the path `chat-file-encryption` gives attaching, through the same upload
function.

### D3. Download with the API key

The route becomes `withAuth(apiKeyValidator, roomMemberTokenValidator)`; `withRoomPermission('chatRead')` applies only to
a room member token, as other routes that take both do. For the API key, `FileService` serves a record of the room that
is sent and not `deleting` when it is `kept`, or listed in a stored message (`ChatMessageRepository.messageHasFile`,
which it then marks `kept`), or of the meeting in progress when that meeting is not encrypted (`metadataSavesChat`
already reads the meeting's metadata; encryption is read from the same metadata, as `chat-file-encryption` designs
it). A stored message proves the file is not of an encrypted meeting, since encryption turns saving off. LiveKit is read
only for a record that is neither kept nor listed. A record of the meeting in progress of an encrypted meeting is `403`;
any other record not served is `404`. Channel and `chat.history` are not checked for the API key. The response is the shared media
response of today, `Range` included.

The OpenAPI of `fileDownload` gains `apiKeyHeader` beside `roomMemberTokenHeader`, the `403` for a file of an encrypted
meeting, and a description of what each credential reaches.

## Several replicas

The command runs in the browser and uses the endpoints any replica serves. The download reads the record in MongoDB, the
meeting's metadata from LiveKit and the object in the shared storage: any replica serves it, as today.

## Risks / Trade-offs

- [A host passes large files] → the limits of the deployment apply as in the input, and the promise waits; the host shows
  its own progress.

## Migration Plan

None: no stored data changes.
