## MODIFIED Requirements

### Requirement: How files show in a message

Each file of a message SHALL show by its type: an image with a preview SHALL show its preview, a PDF with a preview its preview over a footer with the PDF icon, its name and its size, a video or an audio its player, and any other file a card with its name, its type and its size and a button to download it. The card of a file the viewer can show SHALL also have Open. Where the text of a message stands for it (the list of chats, the quote of a reply, "Replying to"), a message without text SHALL show the name of its first file and how many more it has, as "slides.pdf and 2 more". Editing a message SHALL change its text alone, and a message with only files can be given one; an edit SHALL NOT leave it blank (`meeting-chat`).

#### Scenario: Card of a document

- **WHEN** a participant opens a chat that shows a message with `contract.docx` of 312 KB
- **THEN** its card shows `contract.docx`, "Word", "312 KB" and the download button, and no Open

#### Scenario: Image with its preview

- **WHEN** a participant opens a chat that shows a message with `panel.png` and its preview
- **THEN** the message shows the preview of `panel.png` instead of its card

#### Scenario: PDF with its preview

- **WHEN** a participant opens a chat that shows a message with `plan.pdf` of 2.4 MB and its preview
- **THEN** the message shows the preview of the first page of `plan.pdf` over a footer with the PDF icon, `plan.pdf` and 2.4 MB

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

### Requirement: File limits of the deployment

`MEET_FILE_MAX_SIZE_MB` SHALL set the largest size of a file in MB, 50 by default, and `MEET_FILE_ALLOWED_TYPES` the accepted extensions, separated by commas, by default `pdf,md,txt,csv,docx,xlsx,pptx,odt,ods,odp,zip,png,jpg,jpeg,gif,webp,mp4,webm,mov,mp3,m4a,ogg,wav`. The input SHALL name the number of files and the size allowed, never the list of extensions. Meet SHALL refuse to start, naming the variable, when the first is not a whole number above 0 or the second is empty or holds something that is not an extension.

#### Scenario: Smaller limit

- **GIVEN** `MEET_FILE_MAX_SIZE_MB=10`
- **WHEN** a participant attaches a file of 12 MB
- **THEN** it says "12 MB. The limit is 10 MB"

#### Scenario: Only PDF

- **GIVEN** `MEET_FILE_ALLOWED_TYPES=PDF`
- **WHEN** a participant attaches `plan.pdf` and `panel.png`
- **THEN** `plan.pdf` is accepted and `panel.png` is refused by its type

#### Scenario: Limits named by the input

- **GIVEN** a deployment with the default limits
- **WHEN** a participant who can share files attaches `plan.pdf`
- **THEN** under the input it says "Up to 10 files of 50 MB" and names no extension

#### Scenario: Invalid size

- **GIVEN** `MEET_FILE_MAX_SIZE_MB=50MB`
- **WHEN** Meet starts
- **THEN** it logs that `MEET_FILE_MAX_SIZE_MB` must be a whole number above 0 and exits with a non-zero status, without serving

#### Scenario: Invalid extension list

- **GIVEN** `MEET_FILE_ALLOWED_TYPES=` empty
- **WHEN** Meet starts
- **THEN** it logs that `MEET_FILE_ALLOWED_TYPES` must list at least one extension and exits with a non-zero status, without serving

### Requirement: File viewer

Images, PDF, Markdown, text and CSV SHALL open in a viewer in the area of the meeting video, for the participant who opens it alone, while the meeting goes on: the viewer SHALL take that area next to the side panel and the videos of the meeting SHALL move to a column on its left, where they are still seen, until it closes, where the meeting is wider than 790 px, as the side panels (`meeting-layout`), and the area next to the side panel leaves the viewer at least 480 px beside the column; otherwise the viewer SHALL cover the videos. While the column shows, the participant's own floating video SHALL be one more video of the column and float again where it was when the viewer closes, and live captions SHALL show under the viewer and the column together. Opened from a message, it SHALL move between the files of that message, with arrows and the keyboard, showing "2 of 5"; an arrow key with no file in its direction SHALL scroll the content instead. Opened from the list of shared files, it SHALL show that file alone and return to the list when closed. It SHALL close with its button or Escape. On a phone it SHALL take the whole screen, and its arrow SHALL go back to the chat, or to the list when opened from it.

#### Scenario: PDF opened during the meeting

- **WHEN** `bob` opens `plan.pdf` from a message
- **THEN** the viewer shows `plan.pdf`, the videos of the meeting move to a column on its left, and `bob` still sees and hears the meeting and can write in the chat

#### Scenario: Own video while a file is open

- **GIVEN** `bob`, whose own video floats over the meeting
- **WHEN** he opens `plan.pdf`
- **THEN** his own video is one more video of the column, and floats again where it was when he closes the viewer

#### Scenario: Captions while a file is open

- **GIVEN** `bob` with live captions on
- **WHEN** he opens `plan.pdf`
- **THEN** the captions show in a band under the viewer and the column together

#### Scenario: Area too narrow for the column

- **GIVEN** `bob` in a meeting 900 px wide with the chat panel open
- **WHEN** he opens `plan.pdf`
- **THEN** the viewer covers the videos of the meeting, and he still hears the meeting

#### Scenario: Viewer closed

- **GIVEN** `bob` with `plan.pdf` open in the viewer
- **WHEN** he closes it
- **THEN** the videos of the meeting take the whole area again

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

### Requirement: List of shared files

While the room has `config.file.enabled` `true`, the header of each chat SHALL offer the list of its shared files, newest first, to whoever reads it, saying so when it has none. Each item SHALL show the file's type, name, sender, the time of its message and its size, and a download button. Selecting an item SHALL open the file in the viewer when the viewer can show its type. The list SHALL offer no search, and an item SHALL NOT lead to its message.

#### Scenario: Opening the list

- **GIVEN** a chat where `Marcos` sent `boceto.png` at 10:05 and then `Diego` sent `contrato.docx` of 312 KB at 10:15
- **WHEN** a participant reading that chat opens the list from its header
- **THEN** `contrato.docx` is listed first, with "Diego", "10:15", "312 KB" and its download button, and `boceto.png` after it

#### Scenario: Room with files off

- **GIVEN** a room with `config.file.enabled` `false`
- **WHEN** a participant opens the chat
- **THEN** its header offers no list of files

#### Scenario: No files yet

- **WHEN** a participant opens the list of a chat where no file was shared
- **THEN** the list says no files have been shared

#### Scenario: Opening a file the viewer shows

- **WHEN** a participant selects `hoja-de-ruta.pdf` in the list
- **THEN** the viewer shows `hoja-de-ruta.pdf`, with the videos of the meeting in a column on its left

#### Scenario: A file the viewer does not show

- **WHEN** a participant selects `contrato.docx` in the list
- **THEN** no viewer opens, and its download button saves it

#### Scenario: Download from the list

- **WHEN** a participant uses the download button of `demo.mp4` in the list
- **THEN** their browser saves `demo.mp4`

#### Scenario: Moderators chat

- **GIVEN** a meeting where `plan.pdf` was sent to the chat with everyone and `notes.md` to the moderators chat
- **WHEN** a moderator opens the list of the moderators chat
- **THEN** it holds `notes.md` and not `plan.pdf`
