# Design

## Context

The first two changes store each file as a `MeetFile` record in MongoDB and an object `files/<roomId>/<fileId>` (and
`<fileId>.preview`) in the storage of the recordings. The browser uploads the raw body to
`POST /internal-api/v1/rooms/{roomId}/files` with its name in `X-File-Name`; `FileService.upload` checks the meeting,
`fileShare`, the length, the limit, the extension and the head of the content. `PUT .../files/{fileId}/preview` checks
the type of the file and the image header of the preview. Readers load everything from URLs: `<img>` for previews,
`<video>` and `<audio>` for the players, pdf.js with `url` and the text renderers with `fetch`. In an encrypted meeting
`MeetRoomHelper.metadataSharesFiles` is false, so all of it is refused.

In an encrypted meeting livekit-client 2.26 encrypts every data packet with the meeting's key, the header and the
attributes of a text stream included, so the `files` attribute of a chat message is already encrypted end to end. Meet's
browser holds the passphrase it gives to `ExternalE2EEKeyProvider.setKey` (`MeetingUiConfigService.getE2EEKey()`); the key
provider keeps only a non-extractable PBKDF2 `CryptoKey`. The room config cannot change while a meeting runs
(`room-config`), and `FileService.settleMeeting` already deletes every file of a meeting whose room does not save its
chat, which encryption forces. See proposal.md for the decisions.

## Goals / Non-Goals

**Goals:** files and previews encrypted in the browser with a key derived from the meeting's key; a server that keeps
nothing it can read; PDF read in parts; the same interface as in rooms without encryption.

**Non-Goals:** streaming playback of encrypted video or audio (round 1, answer 3); a key of its own for files; checking
the type of an encrypted file on the server; the API key (fifth change, which refuses these files with `403`, D8).

## Decisions

### D1. The file key is derived from the meeting's key in the browser

There is one key the participant knows: the meeting's encryption key, typed or given by `e2ee-key`. The browser derives
from it, once per meeting, a key used only for files, so the bytes of a file are never sealed with the key of the media:

- `meetingFileKey`: PBKDF2-SHA-256 over the passphrase, 100,000 iterations (as LiveKit does for the media), salt
  `openvidu-meet/chat-file/v1/<roomId>`, 256 bits imported as a non-extractable HKDF key.
- The key of each file, and of each preview: HKDF-SHA-256 from `meetingFileKey`, with the random 16-byte salt of the
  file's header and info `openvidu-meet chat file`, as a non-extractable AES-GCM 256 key.

A participant with the same passphrase derives the same keys; one with another derives others and, in any case, never
receives the message (livekit-client drops what it cannot decrypt). A key per file means that two files never share a
nonce under one key. It lives in a new `ChatFileCryptoService` of the library (`services/chat/`), which reads the
passphrase from `MeetingUiConfigService` and keeps the derived `CryptoKey` for the meeting, dropped on leave.

Alternatives: the `CryptoKey` of `getKeys()` (depends on an internal of livekit-client, and its usages could change), or
the media key itself (mixes the two uses). Both rejected in round 4.

### D2. Stored format: a header and chunks of 64 KB

```
header (32 bytes) = "OVMF" | version 0x01 | 3 reserved zero bytes | file salt (16) | nonce prefix (8)
chunk i           = AES-GCM(key, nonce = nonce prefix | uint32 BE i, aad, 64 KB of content) -> 64 KB + 16
aad               = header | last flag (1 byte) | kind (1 byte: 0 file, 1 preview) | SHA-256(name NUL mimeType NUL sizeBytes)
```

The chunk size is fixed by the version, 65,536 bytes; the last chunk holds what remains (at least one byte). Chunk `i`
starts at `32 + i * 65,552`. A chunk moved to another index, a chunk taken from another file, a header changed and a
file cut after a chunk all fail to decrypt, the last because the chunk that ends it carries `last = 1`. The reader takes
`name`, `mimeType` and `sizeBytes` from the message, so a file or preview replaced by another one sealed with the same
key fails to decrypt. The size of the
stored file is `encryptedFileSize(n) = 32 + n + 16 * ceil(n / 65,536)`.

`MEET_ENCRYPTED_FILE_HEADER_BYTES` (32), `MEET_ENCRYPTED_FILE_CHUNK_BYTES` (65,536) and `encryptedFileSize` go in the typings (`meet-ce/typings/src/chat.ts`), internal,
used by the browser and by the server. A preview uses the same format with a header of its own.

Encryption reads the `File` with `slice` one chunk at a time and uploads a `Blob` built from the sealed chunks, which the
browser may keep on disk; memory does not grow with the file.

### D3. What the server checks and stores

`MeetRoomHelper.metadataSharesFiles` no longer looks at encryption, nor does the attach gate of the browser
(`FeatureCalculator.applyRoomConfig`, `domains/rooms/utils/features.utils.ts:20`, drops `&& !roomConfig.e2ee.enabled`), and a new `MeetRoomHelper.metadataIsEncrypted` reads
`config.e2ee.enabled` from the meeting's metadata, the same LiveKit metadata the rest of `FileService` reads. For an
upload in an encrypted meeting `FileService.upload`:

- checks the meeting, `fileShare`, `chatRead` and `chatWrite`, the 10 unsent files and `Content-Length`, as today;
- compares the length with `encryptedFileSize(MEET_FILE_MAX_SIZE_MB * 1,048,576)` and answers `413` naming the limit of
  the file, `MEET_FILE_MAX_SIZE_MB`; an empty body is `415` as today;
- ignores `X-File-Name`, checks neither extension nor head, and stores the record with `name` = `fileId`, `mimeType` =
  `application/octet-stream` and `sizeBytes` = the stored length.

`FileService.uploadPreview` in an encrypted meeting checks owner, moment and permission as today, the length against
`encryptedFileSize(PREVIEW_MAX_BYTES)`, skips `isPreviewable` and `imageHeaderOf`, and stores the object with type
`application/octet-stream`. `fileDownload` and the preview `GET` are unchanged: they serve the stored bytes under the
stored name and type.

No persisted field changes and no migration: a file of an encrypted meeting is told by its meeting, whose config does not
change while it runs, and it does not outlive it (`settleMeeting`, and the periodic clean-up as no stored message lists
it).

### D4. Sending keeps the sender's name, type and size

`POST .../files/send` is unchanged and still gives the files to the message and its chat, which is what `fileDownload`
checks. In an encrypted meeting it answers the records as stored (`fileId` as name), so `ChatService.giveFiles` keeps the
`name`, `mimeType` and `sizeBytes` of the attached file and only takes `fileId` from the server; that is what the message
carries in its encrypted `files` attribute and what the embedded `chatMessageReceived` dispatches.

The browser applies `Accepted files` before encrypting: it reads the first `FILE_HEAD_BYTES` of the file and marks "The
content of this file does not match its type" what `headMatchesExtension` refuses. The message carries `name` =
`normalizeFileName(file.name)` and `mimeType` = `mimeTypeOfExtension(fileExtensionOf(name))`, never `File.type`.
`fileExtensionOf`, `mimeTypeOfExtension`, `headMatchesExtension` (over a `Uint8Array`), `FILE_HEAD_BYTES` and
`normalizeFileName` move from `meet-ce/backend/src/helpers/file-type.helper.ts` to `meet-ce/typings/src/chat.ts`, used by
the server and the browser (replacing `fileExtensionOf` of `models/chat.model.ts`). In an encrypted meeting a file
attached while the limits cannot be read is not uploaded and says "Couldn't upload" with Retry.

### D5. Reading: a decrypting source per use

`ChatFilesService` gains, for encrypted meetings, what the readers need instead of a URL:

- `decryptedBlob(file, onProgress, signal)`: fetches the whole file with the token, checks that its length is
  `encryptedFileSize(file.sizeBytes)`, decrypts chunk by chunk and returns a `Blob` typed by `mimeTypeOfExtension` of the message's `name`. Used by the
  image viewer, the text renderers, the download (an object URL saved under `name` through `FileDownloadService`) and the
  players.
- `decryptedPreview(fileId)`: the same for the preview, whose length the server's answer gives.
- A pdf.js `PDFDataRangeTransport` (D6).

In an encrypted meeting the renderers read the decrypted `Blob` instead of the URL (the image through an object URL,
the text renderers through `Blob.text()`, the PDF through D6); `chat-file` and the viewer pick by the meeting's
encryption. Object URLs are revoked when the component is destroyed, and no reader navigates to one: they feed an `<img>`, a player
or a download. Any decryption
failure, a length that does not match or a missing chunk is `undecryptable` (not `unreadable`, which still offers the
download), shown as "This file could not be decrypted" without a download; a `404` is still "This file is no longer available". A preview that does not decrypt only gives way to the file's card, which keeps its download:
a bad preview does not prove the file bad, and the download says so if it is.

### D6. PDF in parts through a transport of Meet's own

`PdfjsService.open` accepts a ranged source `{ length, read, onError }` besides `url` and `data`, and builds the
`PDFDataRangeTransport` itself, as pdf.js is loaded lazily. Meet's transport
answers `requestDataRange(begin, end)` by fetching with `Range` the chunks that cover it (D2 gives their offsets),
decrypting each and calling `onDataRange` with the bytes asked for. It keeps no chunk once answered; pdf.js keeps what it
received, as it does with a URL. `length` is the `sizeBytes` of the message; the total of the first answer's
`Content-Range` must equal `encryptedFileSize(sizeBytes)`, or the file is unreadable. The preview made at attach reads the plain `File`, as today.

### D7. Players wait for play

In an encrypted meeting `chat-file` shows the `<video>` or `<audio>` element with a play button over it and no `src`.
Pressing it calls `decryptedBlob` with a progress bar on the player, sets the object URL as `src` and plays. Leaving the
message, deleting it or closing the chat cancels the download. When the browser then cannot play it, the card shows, as
today.

### D8. What the fifth change takes from this one

When the fifth change lets `fileDownload` take the API key, it tells a file of an encrypted meeting by
`MeetRoomHelper.metadataIsEncrypted` on the metadata of the meeting the file belongs to, read from LiveKit, and answers
`403`; a file whose meeting is over is deleted or about to be (`404`). No flag is stored for it. To the API key, a file
is served only when kept, listed in a stored message, or of the meeting in progress; a file of an encrypted meeting is
never kept (no stored message lists it), so once its meeting ends it is `404` even before the clean-up deletes it.

### D9. Console and texts

The wizard (`rooms` domain) drops `FILES_E2EE_WARNING` and the encryption condition of the "Share files" toggle and of
`fileShare` in the Room Access step, and adds two restrictions under encryption: "Files shared in the chat are encrypted
too: the server stores them without being able to see them" and "Files shared in the chat are deleted when the meeting
ends", in the 10 locales of `domains/rooms/lang/`. The meeting domain changes `ENCRYPTED_BODY` and `MODERATORS_ENCRYPTED_BODY` ("End-to-end encrypted. Only the
moderators of this meeting can read these messages and files. They are not saved when it ends") and adds "This file could
not be decrypted" in its 10 locales. The OpenAPI descriptions of `config.file.enabled`, `fileDownload` and the internal
upload change wording only.

## Several replicas

Nothing new is coordinated. The file is opaque bytes on the shared storage, written by one replica and served by any;
the key never reaches a replica. Whether a meeting is encrypted is read from LiveKit's metadata, the same from every
replica. The limits are computed, not stored.

## Spike

Before the design is implemented, a throwaway page against a running stack checks: the derivation and the format
round-trip in Chromium, Firefox and WebKit (Playwright), with a moved, a swapped and a cut chunk failing; a PDF of 40 MB
encrypted and opened through the transport, its first page drawn after reading a part of the file only; and a video of
50 MB decrypted to a `Blob` and played. Its result is written here; no spike code is committed.

Result (2026-12-18, Chromium 1243 headless, a local server answering `Range`; Firefox and WebKit are not installed on
the machine and were not tried):

- The derivation takes 33 ms. Sizes 1, 65,535, 65,536, 65,537 and 196,609 round-trip, each stored as
  `encryptedFileSize(n)` bytes. Two encryptions of one content differ. A swapped chunk, a chunk from another file, a file
  cut after a chunk, a truncated header, another passphrase, another name and a preview read as its file all fail.
- A PDF of 40 MB: encrypted in 1.05 s, its first page drawn 390 ms after opening, through 3 `Range` requests that read
  98 KB of the 40 MB, with `disableAutoFetch` and `disableStream`. `transportReady()` is called right after
  `getDocument`.
- A video of 47 MB: encrypted in 1.5 s; downloaded and decrypted to a `Blob` in 0.36 s locally, then played.
- `crypto.getRandomValues` takes at most 65,536 bytes per call, which only matters to tests that fill a buffer.

## Risks / Trade-offs

- A modified client can upload a type that is not allowed, or a preview that is not an image (slide
  `f4-concesion-cifrado`). Only participants with the key read it, and the viewer still runs no script of a Markdown.
- PBKDF2 at 100,000 iterations takes about 100 ms once per meeting, the first time a file is attached or read.
- Changing D1 or D2 later makes files of running meetings unreadable to who joins with the new version; acceptable, as
  replicas run one version and these files never outlive their meeting. The format carries a version for that.
- A whole encrypted video is held as a `Blob` until the message is left; with the 50 MB default this is acceptable.
