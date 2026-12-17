# Design

The change stays in `shared-meet-components`. The topic patterns of the media grant (`chat.all.*`, `chat.moderators.*`)
already cover a new topic, so neither the backend nor the media server changes, and with several Meet replicas nothing
has to be coordinated.

## Approach

- `ChatTopicKind.TYPING = 'typing'` gives the topics `chat.all.typing` and `chat.moderators.typing`. The body is
  `{ "typing": true }` or `{ "typing": false }`.
- It travels as a text stream addressed to the readers of the chat (`readers(channel)`), like every other change of the
  chat, and not as a data packet: in an encrypted meeting a packet hides its recipients from the media server, which then
  delivers it to everyone, and a notice of the moderators chat would reach the speakers. `onChatStream` already discards
  what comes from a participant who may not write in the moderators chat.
- Sending. A small class of `services/chat` holds whether this participant is typing in a chat. The first change that
  leaves text in the input sends `true`, and while the participant is typing a timer sends it again every 2.5 seconds,
  whether or not a key was pressed since. Each change restarts the 5 second pause, whose end stops the timer and sends
  `false`. Emptying the input (a text of only spaces counts as empty), closing the chat or the mention notice and starting
  an edit send `false` too, and an edit in progress never raises it. It is called from what the participant does in the
  input (typing and choosing a mention or an emoji), never from an effect on its text, so a restored draft raises nothing.
- Sending the message stops the timers before the message goes out and sends nothing more: the message itself ends the
  notice for who receives it. When the input is cleared afterwards, `false` is sent if typing had started again meanwhile.
  A failure to send is logged and forgotten.
- Receiving. `ChatChannelState` holds who is typing, in the order they started, each with a timer of 6 seconds that a
  renewal restarts. A `false`, a message of that participant in that chat and the timer remove them. What is shown keeps
  only those present in `remoteParticipants()`, where the names come from, so who leaves needs no handler. Losing
  the connection or the chat clears the state, as it does with the rest of the chat.
- Showing. One pure function turns the names into a translation key and its parameters (one, two, several), used by the
  conversation, outside the block of those who can write, and by the list, with the same three-dot icon, still
  under `prefers-reduced-motion`.

## Trade-offs

- The sender renews the notice instead of sending it once. It costs one small stream to each reader every 2.5 seconds
  per person typing, and it is what makes the notice expire when a connection is lost and reach who joins meanwhile.
- With many people typing in a large meeting the streams grow with typists times readers, as the messages do. The renewal
  interval is a constant, so it can grow if a measurement asks for it.
