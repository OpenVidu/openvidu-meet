# chat-files Delta

## MODIFIED Requirements

### Requirement: How files show in a message

Each file of a message SHALL show by its type: an image or a PDF with a preview SHALL show its preview, a video or an audio its player, and any other file a card with its name, its type and its size and a button to download it. The card of a file the viewer can show SHALL also have Open. Where the text of a message stands for it (the list of chats, the quote of a reply, "Replying to"), a message without text SHALL show the name of its first file and how many more it has, as "slides.pdf and 2 more". Editing a message SHALL change its text alone, and a message with only files can be given one; an edit SHALL NOT leave it blank (`meeting-chat`).

#### Scenario: Card of a document

- **WHEN** a participant opens a chat that shows a message with `contract.docx` of 312 KB
- **THEN** its card shows `contract.docx`, "Word", "312 KB" and the download button, and no Open

#### Scenario: Image with its preview

- **WHEN** a participant opens a chat that shows a message with `panel.png` and its preview
- **THEN** the message shows the preview of `panel.png` instead of its card

#### Scenario: PDF shared before previews existed

- **GIVEN** a message with `plan.pdf`, which has no preview
- **WHEN** a participant opens the chat
- **THEN** `plan.pdf` shows as a card with Open and the download button

#### Scenario: Reply to a message with only files

- **GIVEN** a message of `alice` with `slides.pdf`, `panel.png` and `notes.md` and no text
- **WHEN** `bob` replies to it
- **THEN** the quote above his reply shows `alice` and "slides.pdf and 2 more"

#### Scenario: Text added to a message with only files

- **GIVEN** `alice`, holding `chatRead` and `chatWrite`, who sent `slides.pdf` without text
- **WHEN** she edits the message and saves `final version`
- **THEN** everyone sees `final version` and `slides.pdf` in it, marked "edited"

## ADDED Requirements

### Requirement: Previews of images and PDF

When a participant attaches a PNG, JPEG, GIF or WebP image or a PDF, their browser SHALL make a reduced preview of the image or of the first page of the PDF and upload it after the file. The message SHALL be sent once the previews of its files have uploaded. A file whose preview cannot be made, or fails to upload, SHALL go without one and SHALL NOT hold the message back.

#### Scenario: Photo with its preview

- **GIVEN** `alice` in a room with files on, holding `fileShare`, `chatRead` and `chatWrite`
- **WHEN** she attaches `photo.jpg` and sends the message
- **THEN** the message is sent once `photo.jpg` and its preview have uploaded, and `bob` sees the preview in it

#### Scenario: PDF with a password

- **WHEN** `alice` attaches `secret.pdf`, which needs a password to open
- **THEN** the message is sent without a preview of `secret.pdf`, and readers see its card

#### Scenario: Animated GIF

- **WHEN** a participant opens a chat that shows `party.gif`, which is animated
- **THEN** its preview shows its first frame, and the viewer shows it animated

#### Scenario: Preview that fails to upload

- **GIVEN** `alice`, whose `photo.jpg` has uploaded
- **WHEN** the upload of its preview fails
- **THEN** the message is sent without the preview, and readers see the card of `photo.jpg`

### Requirement: Previews are checked by the server

Meet SHALL accept a preview only from the participant in the meeting who uploaded its file, holding `chatRead`, `chatWrite` and `fileShare` (`403`), before its message is sent (`409`), for a file of an image or PDF type, as a PNG, JPEG or WebP image of at most 640 pixels a side (`415`) and 512 KB (`413`). A preview SHALL be served to whoever may download its file, from any replica, and deleted with it. Meet does not check that it shows its file.

#### Scenario: Preview from another participant

- **WHEN** `bob` uploads a preview for a file that `alice` uploaded
- **THEN** the server answers `403` and the file keeps no preview

#### Scenario: Preview after the message was sent

- **WHEN** `alice` uploads a preview for a file of a message already sent
- **THEN** the server answers `409`

#### Scenario: Preview that is not an image

- **WHEN** a modified client uploads a ZIP file as the preview of `photo.jpg`
- **THEN** the server answers `415` and the file keeps no preview

#### Scenario: Preview of a document

- **WHEN** a modified client uploads a preview for `contract.docx`
- **THEN** the server answers `415`

#### Scenario: Another replica serves it

- **GIVEN** two Meet replicas and `photo.jpg` with its preview uploaded through replica A
- **WHEN** `bob` opens the chat through replica B
- **THEN** he sees the preview of `photo.jpg`

#### Scenario: Preview of a deleted message

- **GIVEN** a message with `photo.jpg` and its preview, deleted by its sender
- **WHEN** a participant asks for the preview
- **THEN** the server answers `404`

### Requirement: Video and audio play in the message

A video or an audio of a message SHALL play inside the message, fetching only the parts it plays. When the browser cannot play its format, the message SHALL show its card with the download button instead.

#### Scenario: Recording played in the chat

- **WHEN** `bob` plays `demo.mp4` in a message and jumps to its middle
- **THEN** it plays from there without downloading the whole file

#### Scenario: Format the browser cannot play

- **WHEN** a participant whose browser cannot play `clip.mov` opens the chat
- **THEN** `clip.mov` shows as a card with the download button

### Requirement: File viewer

Images, PDF, Markdown, text and CSV SHALL open in a viewer over the video of the meeting, for the participant who opens it alone, while the meeting goes on. It SHALL move between the files of the message that opened it, with arrows and the keyboard, showing "2 of 5", and close with its button or Escape. On a phone it SHALL take the whole screen, and its arrow SHALL go back to the chat.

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

### Requirement: Documents in the viewer

The viewer SHALL show a PDF page by page, fetching the parts it shows; Markdown with its format, without running scripts and without loading images from elsewhere, which show their alternative text; text as it is; and CSV as a table with its first row as the header, or as text when it is not a table. Links SHALL open in a new tab, and only `http`, `https` and `mailto` ones.

#### Scenario: Markdown with a script

- **WHEN** `bob` opens `notes.md`, which holds a `<script>` and a heading
- **THEN** the viewer shows the heading and runs nothing

#### Scenario: Markdown with an image from another site

- **WHEN** `bob` opens `notes.md`, which shows `![logo](https://example.com/logo.png)`
- **THEN** the viewer shows "logo" and asks `example.com` for nothing

#### Scenario: Markdown with styles

- **WHEN** `bob` opens `notes.md`, which holds `<div style="background:url(https://example.com/t.png)">` and a `<style>`
- **THEN** the viewer shows its text, asks `example.com` for nothing and the meeting looks the same

#### Scenario: Link of a document

- **WHEN** `bob` selects a link to `https://openvidu.io` in `notes.md`
- **THEN** it opens in a new tab, and the meeting stays in its own

#### Scenario: Link of another scheme

- **WHEN** `notes.md` holds a `javascript:` link
- **THEN** the viewer shows it as text

#### Scenario: CSV

- **WHEN** `bob` opens `sales.csv`
- **THEN** the viewer shows a table whose header is the first row of `sales.csv`

#### Scenario: Large PDF

- **WHEN** `bob` opens a PDF of 40 MB at its first page
- **THEN** the first page shows before the whole file has downloaded

### Requirement: What the viewer cannot show

A Markdown, text or CSV file of more than 2 MB, and a file the viewer cannot draw (damaged, or a PDF with a password), SHALL show in the viewer with what happened and its download button.

#### Scenario: Text too large

- **WHEN** `bob` opens `log.txt` of 3 MB
- **THEN** the viewer says it is too large to show and offers its download

#### Scenario: PDF with a password

- **WHEN** `bob` opens `secret.pdf`, which needs a password
- **THEN** the viewer says it cannot show it and offers its download

#### Scenario: File no longer there when opened

- **WHEN** `bob` opens `plan.pdf`, deleted meanwhile
- **THEN** the viewer says "This file is no longer available"
