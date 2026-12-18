# chat-files Delta

## MODIFIED Requirements

### Requirement: File viewer

Images, PDF, Markdown, text and CSV SHALL open in a viewer over the video of the meeting, for the participant who opens it alone, while the meeting goes on. Opened from a message, it SHALL move between the files of that message, with arrows and the keyboard, showing "2 of 5"; opened from the list of shared files, it SHALL show that file alone and return to the list when closed. It SHALL close with its button or Escape. On a phone it SHALL take the whole screen, and its arrow SHALL go back to the chat, or to the list when opened from it.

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

#### Scenario: Opened from the list

- **GIVEN** a message with `slides.pdf`, `panel.png` and `notes.md`
- **WHEN** `bob` opens `panel.png` from the list of shared files
- **THEN** the viewer shows `panel.png` without arrows or "2 of 3", and closing it shows the list again

#### Scenario: Opened from the list for a message not loaded

- **GIVEN** a room that saves its chat, whose list holds `old.pdf` of a message the chat panel has not loaded
- **WHEN** `bob` opens `old.pdf` from the list
- **THEN** the viewer shows `old.pdf` until he closes it or its message is deleted

## ADDED Requirements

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
- **THEN** the viewer shows `hoja-de-ruta.pdf` over the video of the meeting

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

### Requirement: Filters of the list

The list SHALL be filtered by type with All, the default, Documents, Images and Multimedia. Documents SHALL hold PDF, Markdown, text, CSV and the Office and OpenDocument files; Images the PNG, JPEG, GIF and WebP images; Multimedia video and audio. Any other file, a ZIP included, SHALL show only under All.

#### Scenario: Only documents

- **GIVEN** a list with `entrevistas.zip`, `contrato.docx`, `notas.md`, `hoja-de-ruta.pdf`, `demo.mp4` and `boceto.png`
- **WHEN** the participant selects Documents
- **THEN** the list shows `contrato.docx`, `notas.md` and `hoja-de-ruta.pdf`, newest first

#### Scenario: Filter with nothing to show

- **GIVEN** a chat whose files are all documents
- **WHEN** the participant selects Multimedia
- **THEN** the list says there are no files of that type

### Requirement: What the list holds

In a meeting of a room that saves its chat with `chat.history` `current_meeting` or `all_meetings`, the list SHALL hold every file of the messages that chat's history shows that participant (`meeting-chat`), whether the chat panel has loaded them or not, and those received since. Anywhere else, encrypted meetings and `chat.history` `none` included, it SHALL hold the files of the messages that participant received in the meeting, in an encrypted meeting those they could decrypt.

#### Scenario: File of a message not loaded yet

- **GIVEN** a room that saves its chat with `chat.history` `current_meeting`, where `plan.pdf` was sent and then 40 messages without files
- **WHEN** `carol` joins, opens the chat, which shows the last 20 messages, and opens the list
- **THEN** the list holds `plan.pdf`

#### Scenario: Earlier meeting in the history

- **GIVEN** a room with `chat.history` `all_meetings` whose previous meeting shared `old.pdf`
- **WHEN** a participant of the current meeting opens the list
- **THEN** it holds `old.pdf`, with the date of its message

#### Scenario: Earlier meeting outside the history

- **GIVEN** a room with `chat.history` `current_meeting` whose previous meeting shared `old.pdf`
- **WHEN** a participant of the current meeting opens the list
- **THEN** it does not hold `old.pdf`

#### Scenario: Room that does not save its chat

- **GIVEN** a room with `config.chat.persist` `false` where `alice` sent `plan.pdf` before `carol` joined and `notes.md` after
- **WHEN** `carol` opens the list
- **THEN** it holds `notes.md` and not `plan.pdf`

#### Scenario: Encrypted meeting

- **GIVEN** an encrypted meeting where `alice` and `bob` share one key and `mallory` joined with another
- **WHEN** `alice` and `mallory` each send a file and `bob` opens the list
- **THEN** it holds `alice`'s file and not `mallory`'s
- **AND** its download button saves `alice`'s file decrypted, under its name

### Requirement: The list follows the chat

A file whose message is deleted SHALL leave the open list, and one sent while it is open SHALL appear at its top, without reloading it. A participant who stops reading a chat SHALL lose its list.

#### Scenario: Message deleted while the list is open

- **GIVEN** a participant with the list open, which shows `plan.pdf`
- **WHEN** its sender deletes the message of `plan.pdf`
- **THEN** `plan.pdf` leaves the list

#### Scenario: File sent while the list is open

- **GIVEN** a participant with the list open
- **WHEN** another participant sends `panel.png`
- **THEN** `panel.png` appears at the top of the list

#### Scenario: Message not loaded deleted while the list is open

- **GIVEN** a room that saves its chat, whose list holds `old.pdf` of a message the chat panel has not loaded
- **WHEN** its sender deletes that message
- **THEN** `old.pdf` leaves the list

#### Scenario: Demoted with the list open

- **GIVEN** a moderator with the list of the moderators chat open
- **WHEN** they are demoted to speaker
- **THEN** that list closes

### Requirement: The server serves a chat's files only to its readers

The server SHALL serve the files of a chat's history only to a participant in the meeting whose room member token grants `chatRead` and who reads that chat (`403` otherwise), with the history `chat.history` allows, and SHALL answer `503` while the media server is unavailable. Any replica SHALL serve them.

#### Scenario: Speaker asks for the files of the moderators chat

- **WHEN** a modified client of a speaker holding `chatRead` asks the server for the files of the moderators chat
- **THEN** the server answers `403`

#### Scenario: Participant who left

- **GIVEN** a participant who left the meeting with a token that has not expired
- **WHEN** they ask the server for the files of the chat
- **THEN** the server answers `403`

#### Scenario: Media server unavailable

- **GIVEN** a media server that does not answer
- **WHEN** a participant opens the list of a room that saves its chat
- **THEN** the server answers `503` and the list says it cannot load the files

#### Scenario: Another replica serves the list

- **GIVEN** two Meet replicas and `plan.pdf` sent through replica A in a room that saves its chat
- **WHEN** a participant joins through replica B and opens the list
- **THEN** it holds `plan.pdf`
