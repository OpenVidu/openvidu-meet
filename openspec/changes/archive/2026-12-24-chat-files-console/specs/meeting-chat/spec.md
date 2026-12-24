# Spec Delta

## MODIFIED Requirements

### Requirement: chatMessageUpdated webhook and embedded event

Each edit, and each deletion of one of a message's files through the REST API (`chat-files`), SHALL dispatch the embedded event `chatMessageUpdated`, whose payload is the message after the change (see the typings), to each embedded participant holding `chatRead` who sees it, in any room with chat, their own edits included. In a room that saves its chat, each edit and each such deletion the server stores SHALL send the webhook of the same name at most once, carrying the message as stored (see the OpenAPI). Edits and file deletions loaded with the history SHALL emit nothing.

#### Scenario: Event for an edit

- **GIVEN** two embedded participants holding `chatRead` in a meeting, `alice` and `bob`, where `alice` sent `see you at 5`
- **WHEN** `alice` edits it to `see you at 6`
- **THEN** both hosts receive `chatMessageUpdated` whose payload is the message, with its `messageId`, `text` `see you at 6` and `editDate`

#### Scenario: Event in a room that does not save

- **GIVEN** an embedded participant holding `chatRead` in a meeting of a room with `config.chat.persist` false
- **WHEN** another participant edits a message
- **THEN** the host receives `chatMessageUpdated` with the new text

#### Scenario: Webhook for a stored edit

- **GIVEN** a registered webhook subscribed to `chatMessageUpdated` and a meeting of a room that saves its chat
- **WHEN** a participant edits a message to `see you at 6`
- **THEN** one `chatMessageUpdated` webhook is delivered whose `data` is the message, with `text` `see you at 6`, its `editDate` and its reactions

#### Scenario: Edit sent again

- **GIVEN** a meeting of a room that saves its chat
- **WHEN** a participant's browser sends the same edit again because its confirmation did not arrive
- **THEN** exactly one `chatMessageUpdated` webhook is delivered for it

#### Scenario: Room that does not save

- **GIVEN** a registered webhook subscribed to `chatMessageUpdated` and a meeting of a room with `config.chat.persist` false
- **WHEN** a participant edits a message
- **THEN** no webhook is delivered

#### Scenario: Edited message in the history

- **GIVEN** a room that saves its chat where a message was edited
- **WHEN** an embedded participant joins and the panel loads it
- **THEN** the host receives no `chatMessageUpdated` and no `chatMessageReceived` for it

#### Scenario: Webhook for a deleted file

- **GIVEN** a registered webhook subscribed to `chatMessageUpdated` and a stored message `for today` with `plan.pdf`
- **WHEN** an integrator deletes `plan.pdf` with `chatDeleteFile`
- **THEN** one `chatMessageUpdated` webhook is delivered whose `data` is the message, with `text` `for today`, no `editDate` and the entry of `plan.pdf` carrying its `deleteDate`

#### Scenario: Event for a deleted file

- **GIVEN** an embedded participant holding `chatRead` in a meeting of a room that saves its chat, whose chat shows a message with `plan.pdf`
- **WHEN** an integrator deletes `plan.pdf` with `chatDeleteFile`
- **THEN** the host receives `chatMessageUpdated` whose payload is the message, with the entry of `plan.pdf` carrying its `deleteDate`
