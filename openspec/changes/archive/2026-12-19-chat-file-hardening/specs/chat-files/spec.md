## MODIFIED Requirements

### Requirement: Uploads are checked by the server

The server SHALL accept an upload only from a participant in the meeting whose token grants `chatRead`, `chatWrite` and `fileShare`, in a room that can share files, and answer `403` otherwise. It SHALL hold at most 10 unsent files of one participant, in both chats and across all replicas, also when several uploads arrive at once, answering `409` to one more, and SHALL answer `503` while the storage or the media server is unavailable or while it cannot count the participant's files within about 2 seconds. An upload cut halfway SHALL leave no file that can be sent or downloaded. The name of a file SHALL be stored, and shown to those who receive it, without the characters that change the direction of text.

#### Scenario: Upload without fileShare

- **WHEN** a modified client of a participant without `fileShare` uploads a file
- **THEN** the server answers `403` and stores nothing

#### Scenario: Token that is not in the meeting

- **GIVEN** a room member token of the room granting `fileShare`, whose holder is not in its meeting
- **WHEN** they upload a file
- **THEN** the server answers `403`

#### Scenario: Eleventh unsent file on another replica

- **GIVEN** two Meet replicas and a participant whose modified client uploaded 10 files through replica A without sending them
- **WHEN** it uploads another one through replica B
- **THEN** the server answers `409`

#### Scenario: Many uploads at once

- **GIVEN** two Meet replicas and a participant with no unsent files
- **WHEN** their client uploads 20 files at the same time, 10 through each replica
- **THEN** exactly 10 are accepted and the other 10 are answered `409`

#### Scenario: Files that cannot be counted in time

- **GIVEN** a participant whose unsent files the server is still counting for another upload after about 2 seconds
- **WHEN** they attach a file
- **THEN** the server answers `503` and the file says "Couldn't upload" with Retry

#### Scenario: Page reloaded with files attached

- **GIVEN** a room member who attached 10 files, sent none and reloaded the page
- **WHEN** they join the meeting again and attach a file
- **THEN** it is accepted, and the 10 earlier ones are deleted

#### Scenario: Storage unavailable

- **GIVEN** a deployment whose storage does not answer
- **WHEN** a participant attaches a file
- **THEN** the server answers `503` and the file says "Couldn't upload" with Retry

#### Scenario: Name that reverses its extension

- **WHEN** a participant uploads `invoice_` followed by U+202E and `fdp.zip`
- **THEN** the file is stored and shown as `invoice_fdp.zip`

### Requirement: Files in chat messages for integrators

A chat message with files SHALL carry `files`, one `{ fileId, name, mimeType, sizeBytes }` per file in order, wherever it is served: the `chatMessageReceived` and `chatMessageUpdated` webhooks and embedded events and the history. Its `text` SHALL be `""` when it has none or holds only whitespace. A message without files, a deleted one included, SHALL carry no `files`. In a stored message the server SHALL write `files` from what was uploaded, not from what the sender's client says.

#### Scenario: Webhook for a message with only files

- **GIVEN** a registered webhook subscribed to `chatMessageReceived` and a meeting of a room that saves its chat
- **WHEN** a participant sends `plan.pdf` without text
- **THEN** one webhook is delivered whose `data` has `text` `""` and `files` with one entry holding its `fileId`, `name` `plan.pdf`, `mimeType` `application/pdf` and `sizeBytes`

#### Scenario: Files with a blank text

- **GIVEN** a meeting of a room that saves its chat
- **WHEN** a modified client sends `plan.pdf` with the text `"   "`
- **THEN** the history and the `chatMessageReceived` webhook carry `text` `""`

#### Scenario: Embedded event in a room that does not save

- **GIVEN** an embedded participant holding `chatRead` in a meeting of a room with `config.chat.persist` `false`
- **WHEN** another participant sends `plan.pdf`
- **THEN** the host receives `chatMessageReceived` with `files`

#### Scenario: Deleted message

- **GIVEN** a registered webhook subscribed to `chatMessageDeleted` and a stored message with `plan.pdf`
- **WHEN** its sender deletes it
- **THEN** the webhook's `data` carries no `files`

#### Scenario: Client that lies about a file

- **GIVEN** a meeting of a room that saves its chat
- **WHEN** a modified client uploads `plan.pdf` and sends a message that calls it `salary.xlsx`
- **THEN** the history and the webhook carry `name` `plan.pdf`

### Requirement: File viewer

Images, PDF, Markdown, text and CSV SHALL open in a viewer over the video of the meeting, for the participant who opens it alone, while the meeting goes on. Opened from a message, it SHALL move between the files of that message, with arrows and the keyboard, showing "2 of 5"; an arrow key with no file in its direction SHALL scroll the content instead. Opened from the list of shared files, it SHALL show that file alone and return to the list when closed. It SHALL close with its button or Escape. On a phone it SHALL take the whole screen, and its arrow SHALL go back to the chat, or to the list when opened from it.

#### Scenario: PDF opened during the meeting

- **WHEN** `bob` opens `plan.pdf` from a message
- **THEN** the viewer shows `plan.pdf` over the video, and `bob` still hears the meeting and can write in the chat

#### Scenario: Nobody else sees it

- **WHEN** `bob` opens `plan.pdf` and turns to its third page
- **THEN** nobody else's screen changes

#### Scenario: Moving between files

- **GIVEN** a message with `slides.pdf`, `panel.png` and `notes.md`
- **WHEN** `bob` opens `panel.png` and presses the right arrow
- **THEN** the viewer shows `notes.md` and "3 of 3"

#### Scenario: Arrow with no file in its direction

- **GIVEN** a message with `sales.csv` alone, whose table is wider than the viewer
- **WHEN** `bob` opens it and presses the right arrow
- **THEN** the table scrolls to the right

#### Scenario: Image zoom

- **WHEN** `bob` opens `panel.png` and zooms in
- **THEN** the image grows in the viewer, and he can move around it

#### Scenario: Phone

- **WHEN** `bob`, on a phone, opens `plan.pdf`
- **THEN** the viewer takes the whole screen, and its arrow takes him back to the chat

#### Scenario: Message deleted while open

- **WHEN** the message whose `plan.pdf` `bob` has open is deleted
- **THEN** the viewer closes

#### Scenario: Reading lost while open

- **WHEN** `bob`, demoted, loses the moderators chat while he has one of its files open
- **THEN** the viewer closes

#### Scenario: Opened from the list

- **GIVEN** a message with `slides.pdf`, `panel.png` and `notes.md`
- **WHEN** `bob` opens `panel.png` from the list of shared files
- **THEN** the viewer shows `panel.png` without arrows or "2 of 3", and closing it shows the list again

#### Scenario: Opened from the list for a message not loaded

- **GIVEN** a room that saves its chat, whose list holds `old.pdf` of a message the chat panel has not loaded
- **WHEN** `bob` opens `old.pdf` from the list
- **THEN** the viewer shows `old.pdf` until he closes it or its message is deleted

### Requirement: Documents in the viewer

The viewer SHALL show a PDF page by page, fetching the parts it shows; Markdown with its format, showing the HTML it holds as text and loading no images from elsewhere, which show their alternative text; text as it is; and CSV as a table with its first row as the header and at most 1,000 more rows, saying "Showing the first 1,000 rows. Download the file to see them all" with its download when it has more, or as text when it is not a table. Links SHALL open in a new tab, and only `http`, `https` and `mailto` ones.

#### Scenario: Markdown with a script

- **WHEN** `bob` opens `notes.md`, which holds a `<script>` and a heading
- **THEN** the viewer shows the heading and the `<script>` as text, and runs nothing

#### Scenario: Markdown with an image from another site

- **WHEN** `bob` opens `notes.md`, which shows `![logo](https://example.com/logo.png)`
- **THEN** the viewer shows "logo" and asks `example.com` for nothing

#### Scenario: Markdown with styles

- **WHEN** `bob` opens `notes.md`, which holds `<div style="background:url(https://example.com/t.png)">` and a `<style>`
- **THEN** the viewer shows those tags as text, asks `example.com` for nothing and the meeting looks the same

#### Scenario: Markdown full of HTML

- **WHEN** `bob` opens `notes.md` of 500 KB that holds 100,000 `<div>` tags
- **THEN** the viewer shows them as text within a second, and the meeting goes on responding

#### Scenario: Link of a document

- **WHEN** `bob` selects a link to `https://openvidu.io` in `notes.md`
- **THEN** it opens in a new tab, and the meeting stays in its own

#### Scenario: Link of another scheme

- **WHEN** `notes.md` holds a `javascript:` link
- **THEN** the viewer shows it as text

#### Scenario: CSV

- **WHEN** `bob` opens `sales.csv`
- **THEN** the viewer shows a table whose header is the first row of `sales.csv`

#### Scenario: Long CSV

- **WHEN** `bob` opens `log.csv` of 2 MB with 100,000 rows
- **THEN** the viewer shows its header and its next 1,000 rows, and says "Showing the first 1,000 rows. Download the file to see them all" with its download

#### Scenario: Large PDF

- **WHEN** `bob` opens a PDF of 40 MB at its first page
- **THEN** the first page shows before the whole file has downloaded

### Requirement: What the viewer cannot show

A Markdown, text or CSV file of more than 2 MB, and a file the viewer cannot draw (damaged, a PDF with a password, or a PDF page too long or too narrow to draw), SHALL show in the viewer with what happened and its download button.

#### Scenario: Text too large

- **WHEN** `bob` opens `log.txt` of 3 MB
- **THEN** the viewer says it is too large to show and offers its download

#### Scenario: PDF with a password

- **WHEN** `bob` opens `secret.pdf`, which needs a password
- **THEN** the viewer says it cannot show it and offers its download

#### Scenario: PDF page that cannot be drawn

- **WHEN** `bob` opens `strip.pdf`, whose page is 10 points wide and 100,000 points tall
- **THEN** the viewer says it cannot show it and offers its download

#### Scenario: File no longer there when opened

- **WHEN** `bob` opens `plan.pdf`, deleted meanwhile
- **THEN** the viewer says "This file is no longer available"
