# Design

## Context

- `StorageProvider` reads and deletes, and has no way to write: recordings are written by the egress. Meet has no upload
  endpoint and no multipart parser, and `express.json` only reads JSON bodies, so another content type reaches its route
  as a stream.
- Recordings already stream from the storage with `Range` (`BlobStorageService.getStoredMedia`, `sendRecordingStream`),
  and a browser download carries its token in the query string (`RecordingService.triggerDownload` in the frontend).
- A chat message travels as a LiveKit text stream whose attributes hold everything but the text. The saving connection
  receives the same message apart, and only in rooms that save their chat.
- In a room that does not save, the server never sees a message nor its deletion.
- `RoomRepository.finishMeeting` lets one replica alone handle the end of a meeting. Nothing collects a blob whose
  deletion failed.

## Spike

A throwaway server with Express 5 and the pinned `@aws-sdk/client-s3`, against the MinIO of the local deployment:

- `PutObjectCommand` takes the request as its body with the `Content-Length` of the request, over HTTP, with no
  `@aws-sdk/lib-storage`.
- 20 uploads of 50 MB at once were stored in about 4 s, with the server peaking at 190 to 250 MB of memory: the content is
  not buffered.
- An upload cut halfway left no object. With the default checksums, destroying the body with the request's error ended
  the process with an unhandled `error`. It did not happen with `requestChecksumCalculation: 'WHEN_REQUIRED'`, nor when
  the cut aborts the command through its `abortSignal` without passing the error to the body.

Azure and GCS were not tried: their write streams are the documented ones (`uploadStream`, `createWriteStream`), and task
2.1 covers the cut upload on each provider.

## Goals / Non-Goals

**Goals:** the content never waits in Meet's memory or disk; a record always exists before its content, so nothing is
left that cannot be found; one rule decides which files outlive the meeting.

**Non-Goals:** previews, the viewer and inline content (change 2); encrypted files (3); the list (4); API key and command
(5).

## Decisions

### D1. The record

Collection `MeetFile`, schema version 1, with the fields of the deck: `fileId` (UUID), `roomId`, `meetingId` (the LiveKit
`sid`), `participant` (`participantIdentity`, `participantName`), `name`, `mimeType`, `sizeBytes` and, as the file moves
on, the dates and marks that tell its state:

| State         | What the record has                                                |
| ------------- | ------------------------------------------------------------------ |
| Uploading     | none of the following                                              |
| Uploaded      | `uploadDate`                                                       |
| Sent          | also `messageId` and `channel`                                     |
| Kept          | also `kept: true`: its message is stored with it                   |
| Being deleted | `deleting: true` and `kept: false`, at any point: no longer served |

Indexes: unique `{ fileId }`; `{ roomId, meetingId, messageId }`; and a partial one over `kept: false`, which
every record has from its insertion and the clean-up reads, so its cost does not grow with the files that rooms keep.
`kept: true` is written only on a record that is not `deleting`. The content is at
`<prefix>/files/<roomId>/<fileId>`: the name a person gave never reaches a storage key.

The record is written before the content and deleted after it. A failure at any point leaves a record, and the clean-up
starts from records.

### D2. Internal requests

Under `/internal-api/v1/rooms/{roomId}/files`, with the room member token and the checks of `chatListMessages` (the
permissions, then `MeetingService.isInMeeting`):

| Request                        | What it does                                                                                                 |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `POST /`                       | uploads one file: raw `application/octet-stream` body, its name percent-encoded in `X-File-Name`             |
| `POST /send`                   | `{ messageId, channel, fileIds }`: gives the files to the message                                            |
| `DELETE /{fileId}`             | discards one file of the caller that no stored message keeps; one already sent also needs the right to write |
| `DELETE /`                     | discards every unsent file of the caller; it asks only for a participant in the meeting                      |
| `DELETE /messages/{messageId}` | deletes the files of a message; `403` where the chat is saved                                                |

`GET /internal-api/v1/config/files` serves the limits in force, as `config/captions` serves its own. One file per request
with a raw body needs no multipart parser, and gives each file its own progress, retry and error.

Whether a room can share files is read from the LiveKit metadata of its meeting, as saving the chat is
(`metadataSavesChat`): chat and files enabled, and no encryption.

### D3. Upload

1. `Content-Length` is required (`411`) and compared with the limit before a byte is read (`413`); the stream is cut if
   more arrive. A zero length and an extension out of the list are refused (`415`).
2. The record is inserted, and then the caller's unsent records of the meeting are counted, without those `deleting`: over 10,
   the answer is `409`. Any refusal after the insertion deletes the record. Inserting first means two replicas can refuse one too many, but never accept it.
3. The first 4 KB are read and compared with the table of D4 (`415`). Then the content streams to the storage through
   `StorageProvider.putObject(key, stream, { contentLength, contentType, signal })`, new in the three providers. S3 adds
   the `sseParams()` the configuration asks for.
4. `uploadDate` is written only if the record still exists and is not `deleting`. If it is gone (the room was deleted,
   the meeting ended), the object just written is deleted and the answer is `404`.

A cut request aborts the storage write through its signal, never by destroying the body with the request's error (see
Spike), and deletes object and record. Node cuts any request that takes over 5 minutes (`server.requestTimeout`), which
50 MB exceed below 1.4 Mbps: it is raised to 1 hour, and `headersTimeout` still cuts a client that never sends its
headers.

### D4. Types

One table in the backend gives each known extension its `mimeType` and how its content starts: `%PDF-`; `PK` for ZIP and
the Office and OpenDocument ones; the PNG, JPEG, GIF and WebP signatures; `ftyp` at byte 4 for `mp4`, `m4a` and `mov`
(which also admits the older `moov`, `mdat`, `wide` and `free`); EBML for `webm`; `OggS`; `RIFF`/`WAVE`; ID3 or a frame
sync for `mp3`; and for `txt`, `md` and `csv`, no zero byte unless a UTF-16 mark comes first. A Word file and a ZIP start
the same, so one renamed as the other passes: what the table stops is a program or a page dressed as a document. An
extension out of the table is `application/octet-stream`.

Nothing served can run in Meet's origin: `fileDownload` always answers `Content-Disposition: attachment` and
`X-Content-Type-Options: nosniff`.

### D5. Sending

`ChatService` makes the `messageId` when the first file of a draft is attached and keeps it until the message goes, so
retrying repeats the same request. `POST /send` checks that every file is the caller's, of this meeting, uploaded and
unsent (or already of this same message), that there are at most 10, that the `messageId` is the caller's
(`isChatMessageIdOf`) and that they write in `channel` (`ChatAccessService.canWrite`). It writes them
with one conditional update per file, so it knows which ones it gave. If some update gives nothing, the request
succeeds when every file holds this message by then (an identical request running at once gave them); otherwise the
ones this request gave, never those another request gave to the same message, are released and the answer is `409`.
It answers with the files as the server knows them. Then the message is sent with them in a new stream attribute,
`meet.files`.

This runs in every room. Where the chat is saved, `chat.save` carries `fileIds`; `ChatMessageStoreService` reads the
records that belong to that message, stores `files` in the message from them and then sets `kept`. A resent message
repeats both steps. A message with no text is stored only if one of its files is found.

`livekit-client` sends and delivers a text stream of zero bytes as any other (read in its source; task 4.2 proves it).
A stream header holds 15,000 bytes, shared by the attributes and the identity of each reader. A unit test builds 10 files
of 255-byte names with 50 mentions in a meeting of 30 readers, which fits. If a header is too large, nothing is sent and
the input keeps the text and the files.

The receiver shows at most 10 well-formed entries of `meet.files` and ignores the rest. In a room that does not save, a
modified client can write a false name in its card, but the download carries the name and type the server has.

### D6. Download

`GET /api/v1/rooms/{roomId}/files/{fileId}` accepts only the room member token, by header or in the query as recordings
do. After `chatRead`, the meeting and the channel (`chatAccessOf`), the record must be sent, not `deleting`, and of the
current meeting, or of an earlier one only if it is `kept` and the meeting's metadata saves the chat with
`all_meetings`.
`sendRecordingStream` and `getStoredMedia` become a shared media response that recordings and files use, with the
`Content-Type`, the cache (`private, no-transform` for files, so `compression` leaves `Content-Length` alone) and the
range error as parameters. `Content-Disposition` carries the name as `filename*` in UTF-8 with an ASCII `filename`
fallback: today it is written unescaped, which a quote or an emoji breaks. A failure of the storage or of LiveKit is
`503` for files with the three providers; recordings keep the status they answer today.

In the frontend, `triggerDownload` moves out of the recordings service to a shared one. It does not see the response, so
the card first asks for the file with `Range: bytes=0-0`: on a `404` it says "This file is no longer available" and
downloads nothing.

### D7. Deletion

Deleting marks the records `deleting`, deletes the objects, then the records. The mark alone stops them being served, so
a storage failure costs only a later clean-up.

- Saved chat: once `canWrite` allows the deletion, `ChatChangeStoreService.delete` marks `deleting` the files of that
  `messageId`, `channel` and sender, then marks the message, stored or not, and then deletes the content. A resent
  deletion repeats it. `markDeleted` unsets the message's `files` too. A message without text whose files are gone when
  it arrives is confirmed and not stored, so who joins later sees no deleted line for it.
- Chat not saved: the browser that deletes asks `DELETE /messages/{messageId}`. The server accepts the files' own sender,
  or a caller with `chatAdmin`, who write in that channel. If it fails after one retry, the end of the meeting deletes them.
- Room deleted: its records are marked `deleting`, then `deleteObjectsWithPrefix('files/<roomId>/')`, then the records, in
  the three places that call `chatMessageRepository.deleteAllByRoomId`.

### D8. What outlives the meeting

The end of a meeting, after `finishMeeting`, deletes its files without `kept`. A file survives
only because its message is stored. Before deleting one with a `messageId`, the chat collection is asked
whether that message lists the file in its `files`, in case a replica stopped between storing it and writing `kept`; only
then is `kept` written. In a meeting that saves its chat, the sent files without `kept` are left to the next clean-up, as
a message may still be on its way to the database.

The same function is a scheduled task every 15 minutes (`TaskSchedulerService`, once per cluster). It takes, in pages of
100, the records `deleting` and those without `kept` whose meeting no longer runs. It also takes the records of rooms
that no longer exist (the distinct `roomId` of the collection, which the index answers). If LiveKit cannot say whether it runs,
they are left for the next run.

A page that reloads loses its draft but not what it uploaded, which would use up its 10 places: the first attachment
after entering the meeting, not after a reconnection, asks `DELETE /` first. A participant has one page per identity in a meeting, so nothing else is using them.

### D9. Permission, setting and limits

`fileShare` and `config.file` follow the path of `chatAdmin` and `reactions`: typings, zod, Mongoose, OpenAPI, console.
Migrations: room v14 to v15 (`config.file = { enabled: false }`, `fileShare` in both roles), room member v8 to v9
(`fileShare` in the effective permissions) and chat message v4 to v5 (`files` is optional, so only the version), each
with its `MIGRATION_REV`. `disableFeaturesExcludedByE2EE` does not touch `file`.

`environment.ts` parses the two variables once at startup and stops it as an unknown `MEET_BLOB_STORAGE_MODE` does.

### D10. Interface

The draft of each chat (`ChatChannelState`) gains its attached files with their state (uploading, uploaded, failed,
refused), so they survive closing the panel as the text does. A `ChatAttachmentsComponent` draws them in the input and a
`ChatFileCardComponent` in a message. The interface counts the files of both drafts that
are uploading or uploaded, marks those over 10 as failed without sending them, and Retry counts again: the server's count
is for modified clients. Losing the permission empties them and discards what was uploaded. `textOf` gives
way, where a text stands for a message, to one function that falls back to the file names.

## Several replicas

No state is kept in a process: the records are in MongoDB and the content in the storage, so any replica serves, sends or
deletes what another received. The limit of unsent files is counted after inserting (D3). The end of a meeting is
handled by the replica that wins `finishMeeting`, and the clean-up runs under the scheduler's lock; both are repeatable
and may meet on the same file without harm, because deleting what is gone is not an error.

## Risks / Trade-offs

- [The content goes through Meet twice, up and down] → accepted in the deck; the spike shows memory stays flat. The deck
  has a performance slide to fill with the implementation.
- [The storage fills up] → accepted in the deck: size, types and the room setting are the operator's means.
- [A room member token in the URL of a download] → same as recordings; it expires and stops working when its participant
  leaves the meeting.
- [If the meeting ends during an upload and the replica that receives it stops before deleting what it wrote, that object
  has no record] → two failures at once; deleting the room removes it with its prefix.
- [A proxy in front of Meet with a smaller body limit] → the configuration page says it.
- [An integrator that shows `text` alone finds an empty message] → the changelog and the webhooks page say it.

## Migration Plan

Forward only, at startup. `kept` and the new collection need nothing from older data.
