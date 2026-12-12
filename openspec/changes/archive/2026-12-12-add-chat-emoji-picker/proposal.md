# Proposal

## Decisions

Sixth and last change of chat phase 2. Its contract depends on none of the other five, but it changes the same chat
input, so its branch is cut from `add-chat-mentions` and it is archived after it.

The product record is the definition deck "Chat · Fases 1 a 5" (https://claude.ai/artifact/8ByHiR1SemS4M2sWGWdCC4),
whose phase 2 questions the user answered in the deck before 2026-12-11; each decision cites its slide. The technical
spike of 2026-12-12 (local branch `spike/chat-emoji-picker`, report `chat-emoji-spike-report.md` at the root of the main
checkout, outside the repository) measured what the deck left to prove; the user answered the questions it raised on
2026-12-12.

The picker (deck, the user, before 2026-12-11):

- A button of the chat input opens a picker to add emoji to the message: slide `f2-emoji`. The emoji is part of the
  text: it is saved, quoted and edited like any other character: slide `f2-emoji-2`.
- It offers every Unicode emoji, by category, with search, skin tone and a favourites row by use; reactions to a
  message stay the 8 emoji of the meeting: slide `f2-emoji-decidir`.
- It stays open to pick several and closes with Esc, a click outside or on send; the emoji goes where the cursor was
  and the focus returns to the text: slide `f2-emoji-decidir-2`.
- On narrow touch screens the button is not there: the phone's keyboard already has emoji: slide `f2-emoji-decidir-3`.
- A message of one to three emoji and nothing else shows them at double size; next to text they take the size of the
  letters: slide `f2-emoji-decidir-4`.
- The 500-character limit counts text units, the same in the browser and the server (👍 takes 2, a family 👨‍👩‍👧 takes
  8), and the picker never inserts an emoji that does not fit whole: slide `f2-emoji-decidir-5`.
- No `:name:` shortcut in this phase; the colon is typed as it is: slide `f2-emoji-decidir-6`.
- The emoji travels inside `text`: no new field, event, command or permission: slide `f2-contratos-emoji`.
- The picker is `emoji-picker-element`, with its data served by Meet's own server and fetched only the first time
  someone opens it; it covers Meet's 10 languages and takes the light or dark theme through CSS variables: slides
  `f2-datos-emoji-comp` and `f2-datos-decidir-6`.
- Everything works in any chat, also when the room does not save its messages: slide `f2-alcance`.

The user, 2026-12-12, on the spike's findings (each took the recommended answer):

1. **Embedded bundle.** The webcomponent is one file, so the picker's code reaches every page that embeds it, about
   15 KB more with brotli, even when nobody opens the picker. Accepted as a trade-off; splitting the webcomponent bundle
   is out of scope.
2. **Revalidating the data across origins.** The server exposes `ETag` to cross-origin requests, so the picker of an
   element embedded on another origin revalidates its data instead of downloading it again on every opening.
3. **Content-Security-Policy.** Meet sends none today. openvidu.io documents that a policy in front of Meet, or on a page
   that embeds the element, needs `style-src 'unsafe-inline'` for the picker, and that the picker does not work under
   `require-trusted-types-for 'script'`. No code change.
4. **Loading.** Nothing is downloaded before the picker is first opened; on that first opening its code and its data
   are requested at the same time, not one after the other.
5. **Fixes found by the spike**, part of this change: Esc closes the picker without closing the chat panel; the picker
   fits the chat panel (every category tab visible, a height bounded by the panel's).
6. **Favourites.** As the picker gives them: before any use the row holds its common emoji, then it follows use; they
   are kept by the browser, not by the account.
7. **Characters left.** Shown from 450 characters as "N / 500" next to the send button, in red at 500 or when the
   picker refuses an emoji that does not fit; it also counts while typing text.

The user, 2026-12-12, on the questions the spec review raised (each took the recommended answer):

8. **Spaces between emoji.** "One to three emoji and nothing else" ignores spaces: `🎉 🎉` shows at double size.
9. **Narrow touch screen.** A device whose main pointer is coarse and cannot hover, with a screen whose shorter side
   is under 600 px, in either orientation: a phone held sideways has no button either; a touch tablet keeps it.
10. **Mention notice.** Its answer field has no emoji button; the picker is wherever the chat input is: writing,
    replying and editing.
11. **One store per language.** The picker keeps its data and favourites for each language: after a change of language
    it downloads that language's data on its first opening and its favourites start again.

## Assumptions

- The emoji data is the CLDR set of each language (the only set that covers all 10); it carries no shortcodes, which
  the decision against `:name:` makes unnecessary.
- A language that another bundle adds to Meet, with no emoji data of its own, uses the English data.

## Why

Typing an emoji in the meeting chat today means knowing the operating system's shortcut. Every other chat offers a
picker, and the phase 2 deck decided one: all of Unicode, in the meeting's language and theme, without slowing down
joining a meeting and without depending on a third-party host.

## What Changes

- An emoji button in the chat input (not on narrow touch screens) opens a picker: categories, search, skin tone,
  favourites, in the meeting's language and colours, including the deployment's custom theme.
- Picking inserts at the cursor, keeps the focus in the text and keeps the picker open; Esc, a click outside or sending
  close it.
- The picker never inserts an emoji that would pass 500 characters; the input shows the characters used from 450.
- Messages of one to three emoji show them at double size.
- The emoji data is served by the Meet server, downloaded the first time a browser opens the picker, and revalidated
  afterwards; the server exposes `ETag` to cross-origin requests.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `meeting-chat`: the emoji picker, inserting emoji, no picker on narrow touch screens or in the mention notice, where
  its data comes from and what happens when it cannot load, messages of only emoji; sending messages shows the
  characters used near the limit.
- `embedded-distribution`: cross-origin answers also expose `ETag`.

## Impact

- **REST API, webhooks, embedded API, permissions, room config, persisted data**: none. Emoji are already valid text.
- **HTTP**: `Access-Control-Expose-Headers` gains `ETag`; additive.
- **Meeting UI**: the emoji button and picker, the character counter, double-size emoji messages.
- **Build and size**: the picker loads in a deferred chunk of the SPA (about 13 KB with brotli), the webcomponent
  bundle grows about 15 KB with brotli, and the build output gains the data of the 10 languages (about 4.4 MiB,
  48 to 67 KB with brotli each, downloaded only by those who open the picker).
- **Dependencies**: `emoji-picker-element` and `emoji-picker-element-data` (Apache-2.0) in the frontend, at exact
  versions.
- **Deployment**: no third-party host; a deployment without internet access keeps the picker.
- **PRO**: no new seam; the picker is a component of the library.
- **openvidu.io** (`next`): the chat section of `docs/meet/features/meetings/configuration.md` (the picker, favourites
  kept by the browser for each language, the counter) and what a Content-Security-Policy needs, on the webcomponent
  page and on the advanced deployment page.
