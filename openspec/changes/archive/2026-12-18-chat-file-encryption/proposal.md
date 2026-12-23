# Proposal

## Decisions

Third of the five changes of phase 4 (files) of the definition deck "Chat · Fases 1 a 5"
(https://claude.ai/artifact/8ByHiR1SemS4M2sWGWdCC4), whose screens are the canvas
https://claude.ai/artifact/DyqWRDZdZYkVv1STYGoZqN. All of them were taken by the user: those of the deck on 2026-12-16 and
2026-12-17, and those of the four rounds below on 2026-12-18.

Product:

- With encryption, only who is in the meeting opens the files: the file leaves the browser already encrypted, the server
  stores it without being able to read it, and it is deleted when the meeting ends (slide `f4-cifrado`).
- Meet cannot check the content: a modified client could send a type that is not allowed. Size and permission are still
  checked (slide `f4-concesion-cifrado`).

Public contracts: `fileDownload` serves a file of an encrypted meeting as it is stored (round 3, answer 1); nothing
else changes.

Architecture:

- The key is the meeting's and never leaves the browsers. Meet sees only the permission and the size; the name and the
  type travel inside the encrypted chat message (slide `f4-cifrado-viaje`).

Round 1 (the user, accepting every recommended option):

-   1. The file is encrypted in chunks of 64 KB, each sealed on its own, so a large PDF shows its first page without
       downloading it whole and memory does not grow with the file.
-   2. Images and PDF of an encrypted meeting have previews, encrypted like the file and decrypted to show them.
-   3. Encrypted video and audio play in the message after being downloaded and decrypted whole, with no streaming
       playback.
-   4. When the fifth change lets integrators download files with an API key, a file of an encrypted meeting is refused
       with `403`. This change sets the rule and the fifth inherits it.

Round 3 (the user, accepting every recommended option, with one addition to answer 5):

-   1. Meet keeps nothing of an encrypted file's name or type: its record holds the `fileId` as name and
       `application/octet-stream` as type, which `fileDownload` serves with the stored bytes; the real name, type and size
       travel only in the encrypted message. No new persisted field: the meeting's config, fixed while it runs, says
       whether an upload is encrypted.
-   2. `MEET_FILE_MAX_SIZE_MB` limits the file the participant attaches; the server accepts an encrypted upload up to
       that limit plus what encryption adds to it.
-   3. For an encrypted file the server checks permission, meeting and size, and nothing about type or content; it
       accepts a preview for any unsent file of its sender, up to 512 KB plus the overhead, without checking its image.
       The browser applies every rule of `Accepted files` before encrypting: it reads the start of the file to check its
       content, and the message's type is the one the file's extension names, never the one the system reports. A file
       attached while the limits cannot be read is not uploaded and says "Couldn't upload" with Retry.
-   4. An encrypted video or audio downloads only when its play button is pressed, showing progress, and then plays.
-   5. The wizard drops the warning beside "Share files" and keeps `fileShare` available in the Room Access step while
       encryption is on; the chat panel's notice says "End-to-end encrypted. Only people in this meeting can read these
       messages and files. They are not saved when it ends"; a file that cannot be decrypted says "This file could not
       be decrypted" on its card and in the viewer, without a download; the OpenAPI description of `config.file.enabled`
       stops saying an encrypted room offers no files. Added by the user: the wizard and the documentation say that in
       an encrypted room the files shared are encrypted too and the server cannot see them. The wizard's restrictions
       for encryption list "Files shared in the chat are encrypted too: the server stores them without being able to see
       them" and "Files shared in the chat are deleted when the meeting ends", in every locale.

Round 4 (the user, accepting every recommended option):

-   1. Files are encrypted with the meeting's encryption key, the one the participant types or the host gives, so there
       is no other key to type or share. Internally the browser derives from it, with WebCrypto, a key used only for
       files: PBKDF2-SHA-256 (100,000 iterations) with a salt of Meet's own that names files and the room, then a key per
       file by HKDF-SHA-256 with a random salt of the file. The key never reaches the server.
-   2. The stored file is a 32-byte header (a magic, a format version, the file's salt and a nonce prefix) followed by
       chunks of 64 KB, each sealed with AES-GCM, whose nonce holds the chunk's index and whose additional data marks the
       last chunk, so a part of the file maps to a `Range` and a moved, swapped or cut chunk fails to decrypt. Previews
       use the same format.
-   3. pdf.js reads an encrypted PDF through a `PDFDataRangeTransport` of Meet's own, which fetches the chunks that
       cover each range it asks for and decrypts them.

Round 6 (the user, accepting both recommended options, after the first review of the specification):

-   1. The additional data of every chunk also binds the kind (file or preview) and a digest of the `name`, `mimeType`
       and `sizeBytes` the message carries, so a file or preview replaced on the server by another one sealed with the
       same key fails to decrypt.
-   2. The moderators chat's encrypted notice becomes "End-to-end encrypted. Only the moderators of this meeting can read
       these messages and files. They are not saved when it ends".

## Facts this change rests on

Looked up in the specs and the code, not asked:

- An encrypted room keeps `config.file.enabled` and offers no files: the server refuses uploads (`metadataSharesFiles`
  is false with `e2ee.enabled`) and the wizard warns "Sharing files is not available yet with end-to-end encryption"
  (`chat-files`, first change, round 1, answer 5).
- Files of an encrypted meeting are already deleted when it ends: `FileService.settleMeeting` deletes every file of the
  meeting when the room does not save its chat, and encryption forces `chat.persist` off; the periodic clean-up deletes
  what a replica that stops leaves behind, as no stored message lists them.
- The room config cannot change while a meeting runs (`room-config`, `Config fixed during a meeting`), so the meeting's
  metadata says reliably whether an upload is encrypted.
- Chat messages of an encrypted meeting travel encrypted with the meeting's key: livekit-client 2.26 encrypts every data
  packet, the header of a text stream and its attributes included, which is where a message carries its `files`. A
  participant with a different key does not receive the message, so they never see its files (`meeting-chat`, `Chat in
encrypted meetings`). One who joins later sees no earlier message, so no earlier file (`Messages last only the
meeting`).
- An encrypted meeting sends no chat webhook, since nothing is stored (`chatMessageReceived webhook`); the embedded
  `chatMessageReceived` event is dispatched by the browser, which reads the decrypted message.
- livekit-client keeps the key as a non-extractable PBKDF2 `CryptoKey` (`createKeyMaterialFromString`), usable to derive
  other keys; Meet holds the passphrase it gave to `ExternalE2EEKeyProvider.setKey`.
- The server checks an upload's extension and the head of its content (`headMatchesExtension`), and a preview's image
  header and size (`imageHeaderOf`); none of them can run on ciphertext.
- The players and the viewer today load the file from its URL (`<video src>`, `<img src>`, pdf.js with `url`), which
  cannot decrypt.

## Assumptions

- The API key still gets `401` from `fileDownload` for every file in this change; the `403` of round 1, answer 4 is
  written into `chat-files` by the fifth change, which first accepts the API key and tells a file of an encrypted
  meeting from the metadata of its running meeting (design D8).
- An empty upload is still refused with `415` in an encrypted meeting.
- Saving a decrypted file builds it from its decrypted chunks in a `Blob`, which the browser may keep on disk; with the
  50 MB default this is acceptable, and a streamed save (File System Access) is not needed.
- The `sizeBytes` a message carries in an encrypted meeting is the size of the file attached, as the sender's browser
  says.

## Why

Encrypted rooms are the ones whose participants care most about who reads what they share, and today they are the only
rooms where nothing can be shared: the toggle stays on and the chat offers no files. This change lets them share files
with the same guarantee as their messages: only who holds the meeting's key reads them.

## What Changes

- **Sharing in encrypted meetings.** The attach button, pasting and dropping work in encrypted meetings. The browser
  encrypts each file in chunks with a key derived from the meeting's key and uploads the ciphertext; the message carries
  the name, type and size, encrypted with the rest of the message.
- **Reading.** Previews of images and PDF are encrypted too and decrypted to show them. The viewer and the download
  decrypt the file; a PDF is read in parts, chunk by chunk; video and audio are downloaded and decrypted whole before
  they play.
- **Server.** For an encrypted meeting it checks the permission, the meeting, the size and the unsent limit, and keeps
  no name or type of the participant's. Files are still deleted when the meeting ends.
- **Console.** The wizard stops saying files are not available with encryption, and `fileShare` stays available in its
  Room Access step.

The changes that follow: 4, the list of files and its filters; 5, integration (files in the `chatSendMessage` command
and download with the API key, refusing files of encrypted meetings with `403`).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `chat-files`: who can share (encryption no longer excludes it), the wizard, the server's checks of an encrypted upload
  and its preview, how encrypted files show and open, and a new requirement on files of encrypted meetings.
- `meeting-chat`: the encryption notices of the chat with everyone and of the moderators chat.

`meeting-media`, `recordings`, `room-config`, `rooms`, `permissions` and `room-members` were read: what they say stays true.

## Size

Ten spec deltas: eight of `chat-files` (six modified requirements and two added, one of which says that files use the
meeting's key) and two of `meeting-chat`. The work is mostly in the meeting interface (encryption and decryption of
files and previews, the PDF transport, the players) and small on the server (skipping the checks that cannot run on
ciphertext and the limit with the overhead).

## Impact

- **Meeting UI** (`shared-meet-components`): attaching, previews, the card, the players, the viewer and the download in
  encrypted meetings; new translations in every locale.
- **Console UI**: the "Share files" warning goes, the `fileShare` toggle of the Room Access step stays available, and
  the encryption restrictions gain two sentences, in every locale.
- **Internal REST API**: the upload and preview endpoints accept encrypted bodies in encrypted meetings without the name
  header; no compatibility promise.
- **Public REST API**: `fileDownload` unchanged in shape; for an encrypted file it serves the stored bytes as
  `application/octet-stream` under the `fileId`. Not a breaking change: files of encrypted meetings did not exist. The description of `config.file.enabled` changes wording only.
- **Webhooks**: none (encrypted meetings send no chat webhooks).
- **Embedded API**: no new attribute, command or event; `files` of `chatMessageReceived` in an encrypted meeting carry
  what the sender's browser put in the message.
- **Data**: no persisted field changes and no migration.
- **Deployment**: no new variable. A reverse proxy's request body limit must exceed `MEET_FILE_MAX_SIZE_MB` by what
  encryption adds (32 bytes plus 16 per 64 KB, under 13 KB for 50 MB). With several replicas nothing changes: the file is opaque bytes on the shared
  storage, and the key never reaches the server.
- **PRO**: no new seam.
- **Typings**: internal constants of the encrypted format and `encryptedFileSize`, shared by the browser and the server.
- **openvidu.io** (`next`): `docs/meet/features/meetings/e2e-encryption.md` and `docs/meet/features/meetings/chat.md`,
  both saying that files shared in an encrypted room are encrypted too and the server cannot see them.
