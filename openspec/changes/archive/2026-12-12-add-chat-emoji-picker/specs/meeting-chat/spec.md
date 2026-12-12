## ADDED Requirements

### Requirement: Emoji picker in the chat input

The chat input of a participant holding `chatWrite` SHALL have an emoji button that opens a picker of every Unicode emoji by category, with search, skin tone and a row of favourites ordered by use, kept by the browser for each language. The picker SHALL show in the meeting's language and take the meeting's light or dark theme and the colours of the deployment's custom theme (`appearance`). Reactions to a message SHALL stay the 8 emoji of the meeting.

#### Scenario: Opening the picker

- **GIVEN** `ana` holding `chatWrite` in a meeting, with the chat panel open
- **WHEN** she presses the emoji button of the chat input
- **THEN** the picker opens above the input, with its categories, its search field and its favourites row

#### Scenario: Picker in the meeting's language

- **GIVEN** `ana` in a meeting whose language is Spanish
- **WHEN** she opens the picker and searches `corazón`
- **THEN** the picker's labels are in Spanish and the results hold ❤️

#### Scenario: Favourites follow use

- **GIVEN** `ana` who picked 🚀 three times in a meeting
- **WHEN** she opens the picker in a later meeting on the same browser, in the same language
- **THEN** 🚀 is in the favourites row

#### Scenario: Custom theme

- **GIVEN** an enabled custom theme with a dark base and its own `surfaceColor` and `accentColor`
- **WHEN** a participant opens the picker in a meeting
- **THEN** the picker takes the theme's surface and accent colours on a dark background

#### Scenario: Read-only chat

- **GIVEN** `luis` holding `chatRead` but not `chatWrite`
- **WHEN** he opens the chat panel
- **THEN** there is no emoji button

### Requirement: Inserting emoji

A picked emoji SHALL replace the selection, or go at the cursor, of the chat input, and the focus SHALL return there with the cursor after it. The picker SHALL stay open to pick several and SHALL close with Esc, without closing the chat panel or ending an edit or a reply, with a click outside it, or on send. It SHALL NOT insert an emoji that does not fit whole within the 500-character limit, and SHALL turn the characters counter red instead. This holds when writing, replying and editing.

#### Scenario: Several emoji at the cursor

- **GIVEN** `ana` whose chat input holds `ab` with the cursor between `a` and `b`, and the picker open
- **WHEN** she picks 😀 and then 😃
- **THEN** the input holds `a😀😃b` with the cursor before `b`, the focus in the input and the picker still open

#### Scenario: Esc closes only the picker

- **GIVEN** `ana` with the picker open in the chat panel
- **WHEN** she presses Esc
- **THEN** the picker closes and the chat panel stays open

#### Scenario: Esc while editing

- **GIVEN** `ana` editing her message `see you`, with the picker open
- **WHEN** she presses Esc
- **THEN** the picker closes and the input still edits `see you`

#### Scenario: Sending closes the picker

- **GIVEN** `ana` with the picker open and `great 🎉` in the input
- **WHEN** she presses Enter
- **THEN** the message `great 🎉` is sent and the picker closes

#### Scenario: Emoji that does not fit

- **GIVEN** `ana` whose chat input holds 499 characters, with the picker open
- **WHEN** she picks 👍
- **THEN** the input does not change and the characters counter shows `499 / 500` in red

#### Scenario: Emoji in an edit

- **GIVEN** `ana` editing her message `see you`
- **WHEN** she picks 👋 at the end and saves the edit
- **THEN** every participant sees the message `see you👋`, marked as edited

### Requirement: No emoji picker on narrow touch screens

On a device whose main pointer is coarse and cannot hover, with a screen whose shorter side is under 600 px, in either orientation, the chat input SHALL have no emoji button; the device's keyboard provides emoji, and messages typed with it behave like any other text. The answer field of a mention notice SHALL have no emoji button on any device.

#### Scenario: Phone

- **GIVEN** `ana` holding `chatWrite` on a touch phone 390 px wide
- **WHEN** she opens the chat panel
- **THEN** the chat input has no emoji button

#### Scenario: Phone held sideways

- **GIVEN** `ana` holding `chatWrite` on a touch phone of 844 x 390 px, held sideways
- **WHEN** she opens the chat panel
- **THEN** the chat input has no emoji button

#### Scenario: Tablet

- **GIVEN** `ana` holding `chatWrite` on a touch tablet of 820 x 1180 px
- **WHEN** she opens the chat panel
- **THEN** the chat input has the emoji button

#### Scenario: Narrow desktop window

- **GIVEN** `ana` holding `chatWrite` on a computer with a mouse, in a window 500 px wide
- **WHEN** she opens the chat panel
- **THEN** the chat input has the emoji button

### Requirement: Emoji data comes from the Meet server

The picker's data SHALL be served by the Meet server for each of Meet's languages and SHALL be downloaded only the first time a browser opens the picker in each language, never on joining a meeting nor from a third-party host. Later openings SHALL revalidate it without downloading it again, also in an element embedded on another origin. When the data cannot be loaded or stored, the picker SHALL show an error and the chat input SHALL keep working.

#### Scenario: Joining downloads no emoji data

- **GIVEN** a participant who never opened the picker in this browser
- **WHEN** they join a meeting and open the chat panel
- **THEN** the browser has downloaded no emoji data

#### Scenario: No third-party host

- **GIVEN** a Meet deployment whose browsers can reach only the Meet server
- **WHEN** a participant opens the picker
- **THEN** the picker shows its emoji

#### Scenario: Opening it again

- **GIVEN** a participant who already opened the picker in this browser
- **WHEN** they open it in another meeting
- **THEN** the browser revalidates the data and the server answers without sending it again

#### Scenario: Data unavailable

- **GIVEN** a browser where the emoji data cannot be loaded
- **WHEN** `ana` opens the picker, then types `hello` and presses Enter
- **THEN** the picker shows an error and `hello` is sent

#### Scenario: Embedded on another origin

- **GIVEN** the element on `https://app.example.com` showing a meeting of the Meet server on `https://meet.example.com`, where the participant already opened the picker
- **WHEN** they open the picker again
- **THEN** the data is revalidated and not downloaded again

### Requirement: Messages of only emoji

A message whose text is one to three emoji and nothing else, spaces aside, SHALL show them at double size, live and in the history; a message with any other character, or with more than three emoji, SHALL show them at the size of the text.

#### Scenario: Only emoji

- **GIVEN** a meeting with `ana` and `luis`
- **WHEN** `ana` sends `🎉🎉🎉`
- **THEN** `luis` sees the three emoji at double size

#### Scenario: Emoji next to text

- **GIVEN** a meeting with `ana` and `luis`
- **WHEN** `ana` sends `great news 🎉`
- **THEN** `luis` sees 🎉 at the size of the text

#### Scenario: Emoji between spaces

- **GIVEN** a meeting with `ana` and `luis`
- **WHEN** `ana` sends `🎉 🎉`
- **THEN** `luis` sees the two emoji at double size

#### Scenario: Four emoji

- **GIVEN** a meeting with `ana` and `luis`
- **WHEN** `ana` sends `🎉🎉🎉🎉`
- **THEN** `luis` sees them at the size of the text

## MODIFIED Requirements

### Requirement: Sending messages

A participant who can write SHALL send a message with the send button or the Enter key, and, in a meeting wider than 790 px, the input SHALL show the hint "Press Enter to send". A message SHALL be at most 500 characters, counted as UTF-16 code units in the browser and the server alike (👍 counts 2), consecutive spaces SHALL collapse into one, and a message that is empty or only a space SHALL NOT be sent. From 450 characters the input SHALL show the characters used as "N / 500", in red at 500.

#### Scenario: Enter sends

- **GIVEN** a participant typing `hello` in the chat input
- **WHEN** they press Enter
- **THEN** the message is sent and the input is cleared

#### Scenario: Send hint

- **GIVEN** a participant who can write, in a meeting 1280 px wide
- **WHEN** they open the chat panel
- **THEN** the hint "Press Enter to send" shows under the input

#### Scenario: Blank message

- **GIVEN** a participant whose chat input holds only a space
- **WHEN** they press send
- **THEN** no message is sent

#### Scenario: Length limit

- **GIVEN** a participant typing in the chat input
- **WHEN** they reach 500 characters
- **THEN** the input accepts no more characters and shows `500 / 500` in red

#### Scenario: Characters used

- **GIVEN** a participant whose chat input holds 449 characters, with no counter shown
- **WHEN** they type one more
- **THEN** the input shows `450 / 500`

#### Scenario: An emoji counts its units

- **GIVEN** a participant whose chat input holds 450 characters
- **WHEN** they type 👍
- **THEN** the input shows `452 / 500`
