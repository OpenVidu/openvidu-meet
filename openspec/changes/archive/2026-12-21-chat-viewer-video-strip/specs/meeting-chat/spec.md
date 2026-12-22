## MODIFIED Requirements

### Requirement: Mention notice

While the chat panel is closed, a new message that mentions the participant SHALL raise, instead of the new-message notice, a notice reading "<sender> mentioned you" with its text and, only while they hold `chatWrite`, a field to reply; using it opens the chat, and sending from the field replies to that message and closes it. The chat button SHALL show a mention mark beside the unread count until the chat opens, they reply from the notice or no unread mention is left. Replying from the notice SHALL count the message it replies to as read, taking one from the unread count; the other unread messages stay counted.

#### Scenario: Mentioned with the chat closed

- **GIVEN** `sara` with the chat panel closed
- **WHEN** `ana` sends a message that mentions her
- **THEN** a notice reads "Ana López mentioned you" with the message's text and a field to reply, and a sound plays
- **AND** the chat button shows the mention mark and the unread count goes up by one

#### Scenario: Using the notice

- **GIVEN** `sara` with a mention notice on screen
- **WHEN** she uses it
- **THEN** the chat panel opens showing the message, and the mention mark goes away

#### Scenario: Replying from the notice

- **GIVEN** `sara` with the chat panel closed, an unread count of 3 and a mention notice from `ana`
- **WHEN** she types `on it` in the notice's field and sends it
- **THEN** every participant holding `chatRead` sees `on it` from `sara` as a reply to `ana`'s message
- **AND** the notice closes, the mention mark goes away and the unread count goes down to 2

#### Scenario: Read-only participant mentioned

- **GIVEN** `sara` holding `chatRead` but not `chatWrite`, with the chat panel closed
- **WHEN** `ana` sends a message that mentions her
- **THEN** the mention notice is raised and shows no field to reply

#### Scenario: Mentioning the whole meeting

- **GIVEN** `luis` and `sara` with the chat panel closed
- **WHEN** `ana` sends a message that mentions the whole meeting
- **THEN** both get a mention notice and `ana` gets none

#### Scenario: Mention added by an edit

- **GIVEN** `sara` with the chat panel closed
- **WHEN** `ana` edits one of her messages to mention her
- **THEN** no notice is raised, no sound plays and neither the unread count nor the mention mark changes
- **AND** once `sara` opens the chat panel, the message shows highlighted to her
