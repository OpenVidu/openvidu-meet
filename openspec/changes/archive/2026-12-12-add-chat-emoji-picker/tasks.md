# Tasks

Sixth and last change of chat phase 2, after `add-chat-mentions`. It follows decisions 1 to 7 of the user, taken on
2026-12-12, and 8 to 11 of the spec review, on top of the deck's. No typings change: emoji travel inside `text`.

## 1. Backend

- [x] 1.1 `server.ts`: `ETag` in the CORS `exposedHeaders`; an integration test that a static file answered to a request with an `Origin` lists `ETag` in `Access-Control-Expose-Headers`, and that the same request with its `If-None-Match` is answered `304` (scenario "Revalidating from another origin"); update `generate-room-member-token.test.ts`, which pins the header's value, to expect `RateLimit,Content-Disposition,ETag`

## 2. Frontend

- [x] 2.1 Dependencies `emoji-picker-element` and `emoji-picker-element-data` at exact versions in `meet-ce/frontend/package.json`, the lockfile regenerated in a checkout without meet-pro; `copy-livekit-assets.mjs` copies the CLDR data of the 10 languages to `src/assets/emoji/<meet language>.json` (`cn` from `zh`), git-ignored
- [x] 2.2 `ChatEmojiPickerComponent` as in the design (language, data URL through `AssetsService`, interface strings per language, theme classes, CSS variables mapped to `--ov-*`, 9 columns, height bounded by the panel, outside press closes); Karma tests
- [x] 2.3 Chat input: the emoji button (not on touch screens whose shorter side is under 600 px, never in the mention notice), the deferred picker created on each opening with the chunk loaded and the data preloaded at the same time on the first one, insertion at the caret with the focus back and the bound value updated, the refusal of an emoji that does not fit, one popup at a time with the `@` list, Esc closing only the picker (not the panel, not an edit or a reply), the picker's error state when its data cannot load, closing on send and on saving an edit; the counter from 450 (red at 500 and after a refusal); as the Design artboards "Main", "EmojiLimite" and "MovilSinSelector"; i18n keys `PANEL.CHAT.EMOJI` and `PANEL.CHAT.CHARACTERS_USED` in every language file; Karma tests
- [x] 2.4 `isOnlyEmoji` and the `only-emoji` class on the message item, live, in the history and after an edit, not in quotes or notices; as the Design artboard "EmojiGrande"; Karma tests (one, three and four emoji, spaces between them: double size; text next to an emoji: text size; a flag, a keycap `1️⃣`, a ZWJ family, a skin tone: double size; `©` and `™` alone: text size)
- [x] 2.5 SPA e2e in `chat.test.ts`, a group "Emoji picker" with the scenarios of the delta spec: opening, language, favourites in a later meeting on the same browser context and language, custom theme (the picker's computed background is the theme's `surfaceColor`), read-only chat, several emoji at the cursor, Esc, Esc while editing, sending, the emoji that does not fit, an edit, phone, phone held sideways, tablet and narrow desktop window, no emoji data on joining, no request to another host (every request to a host other than the Meet server and the media server aborted), data unavailable (the data request aborted), opening it again (no second `GET` of the data), only emoji, next to text, emoji between spaces, four emoji, the counter's scenarios of "Sending messages"
- [x] 2.6 Webcomponent e2e in a new `meet-ce/frontend/webcomponent/tests/e2e/chat-emoji.test.ts`: the picker opens and inserts in the element on the testapp's origin, and opening it again does not download the data a second time (scenario "Embedded on another origin"); add the file under `meeting-chat` in `scripts/dev/test-areas.mjs` so the change selects it

## 3. Checks the spike left open

- [x] 3.1 With the network panel of the e2e run (or `page.on('request')`), confirm that the first opening requests the chunk and the data at the same time and that no second request is made for the data, not even a `304`; report the before and after timings of a cold opening on simulated 4G
- [x] 3.2 Rebuild and compare the sizes with the spike's table (initial SPA bundle, deferred chunk, webcomponent bundle); report any difference over 10%

## 4. Release surfaces

- [x] 4.1 `CHANGELOG.md`, unreleased release: Added › UI, one **Chat emoji** bullet (the picker, double-size emoji messages, the characters counter); Improved › Integration, cross-origin answers expose `ETag`
- [x] 4.2 openvidu.io `next`, `docs/meet/features/meetings/configuration.md`: the picker in the chat section (categories, search, skin tone, favourites kept by the browser for each language, no button on phones, its data served by the Meet server), the counter, emoji-only messages
- [x] 4.3 openvidu.io `next`, the webcomponent installation page (`docs/meet/embedded/reference/webcomponent.md`): what a Content-Security-Policy on the host page needs for the chat's emoji picker (`style-src 'unsafe-inline'`, `connect-src` of the Meet server) that `require-trusted-types-for 'script'` is not supported, and that a host page defining its own `emoji-picker` element shares it with Meet's; the same note, for a policy in front of Meet, in `docs/meet/deployment/advanced.md`
- [x] 4.4 When archiving, add "write with emoji" to the summary of the `meeting-chat` Purpose

## Workflow

- `./meet.sh verify`, then `refactorer`, then the tests `./meet.sh affected` lists, then `change-reviewer`.
- `/opsx:archive` inside the same pull request, before merging, and `./meet.sh verify --only openspec --all` afterwards.
