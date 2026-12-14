# Design

## Context

The chat input is a textarea in `chat-panel.component.html` with `maxlength` 500 (`MAX_CHAT_MESSAGE_LENGTH`), shared by
writing, replying and editing (the banner above it says which), with the `@` list of `add-chat-mentions` above it. The
server checks the same limit on `text.length`, so both already count UTF-16 code units. Emoji are plain text everywhere
else: the message, its quote, its edit, the webhooks and the history carry them unchanged.

The spike of 2026-12-12 (local branch `spike/chat-emoji-picker`, commit `d4cae137`) built a minimal picker with
`emoji-picker-element` 1.30.0 and measured it:

- The picker loads in a deferred chunk of 13 KB with brotli; the SPA's initial bundle grows 0.5 KB; the webcomponent,
  one file, grows 15 KB.
- The data of each language weighs 48 to 67 KB with brotli.
- The first opening takes about 190 ms on a local network, 360 ms on simulated 4G and 19 ms when reopened.
- The light and dark theme and the deployment's custom theme apply through CSS variables alone.
- There were no CSP violations in the SPA, the iframe or the webcomponent: Meet sends no policy.

## Decisions

### The library and its data

- `emoji-picker-element` and `emoji-picker-element-data`, at exact versions in `meet-ce/frontend/package.json`; both
  Apache-2.0, ESM, with no dependencies. The picker is a custom element with an open Shadow DOM, and it keeps its data
  and favourites in IndexedDB.
- `scripts/copy-livekit-assets.mjs` copies `emoji-picker-element-data/<locale>/cldr/data.json` to
  `src/assets/emoji/<meet language>.json`. The Meet language `cn` maps to `zh`; the others keep their code. The target
  folder is git-ignored, like the other vendored assets.
- The backend's `express.static` serves the data with compression, a weak `ETag` and `Cache-Control: public,
max-age=0`. `AssetsService.resolve` builds the URL, so the SPA, the iframe and the webcomponent all fetch from the Meet
  server. No CDN is involved.
- The picker revalidates its data with a `HEAD` and compares the `ETag`. Across origins it can read the `ETag` only once
  `server.ts` adds it to `exposedHeaders`. Without that, the picker downloads the whole file on every opening; the spike
  saw `GET`, `HEAD`, `GET`.

### Component

- `ChatEmojiPickerComponent` is a standalone component of the library, next to the chat panel. It takes over from the
  spike, with:
    - `picked` and `closed` outputs;
    - an outside press closed through `composedPath()`, the button it opens from excluded;
    - the `light` or `dark` class from `MeetingThemeService.currentTheme()`;
    - `locale` and `dataSource` from `TranslateService.selectedLanguageOption()`, English for a language without emoji
      data (`AvailableLangs` admits languages other bundles add);
    - the picker's interface strings imported per language: `pt` from `pt_PT`, `cn` from `zh_CN`, English built in.
- The chat panel renders `@if (emojiPickerOpen()) { @defer (on immediate) { <ov-chat-emoji-picker …/> } }`, as the
  spike does. The picker is therefore created on each opening and takes the language in use at that moment. Its chunk
  loads on the first opening only.
- The first opening requests the chunk and the data at the same time. On the click, the panel adds
  `<link rel="preload" as="fetch" crossorigin>` for the data URL, in the mode of the picker's own request, while the
  `@defer` block loads the chunk. The picker's request then consumes the preloaded answer without revalidating it. A
  plain `fetch` would not do: the data is served with `max-age=0`, so the picker's request would go back to the server
  as a conditional one, and its round trip would stay in series.
    - The implementer checks that the network shows no second request for the data on the first opening, not even a
      `304`.
    - If the preload is not consumed, the requests stay one after the other. That is a performance loss only, so it is
      reported rather than blocking the change.
- The theme maps the picker's CSS variables to Meet's `--ov-*` variables in the component's stylesheet:
    - `--background` to the surface;
    - `--indicator-color` and `--outline-color` to the accent;
    - `--input-*` and `--button-*` to the input and secondary colours;
    - `--num-columns: 9`, so the nine category tabs fit the panel of about 340 px.

    The picker's height is `min(340px, 100% of the messages area)`, so it never hides the panel header or a notice.

### Chat input

- An emoji button (`mood` icon, `PANEL.CHAT.EMOJI`) sits between the `@` button and the send button, as in the Design
  artboard "Main". It is shown only while the input is shown, which takes `chatWrite`. A media query hides it on
  `(hover: none) and (pointer: coarse) and (max-width: 599px)` and on `(hover: none) and (pointer: coarse) and
(max-height: 599px)`, so a phone loses it in both orientations and a tablet keeps it. The answer field of the mention
  notice is not the chat input and gets no button.
- Picking an emoji follows these rules:
    - It replaces `selectionStart..selectionEnd` with the emoji, puts the caret after it and gives the focus back to the
      textarea.
    - It updates the bound value the way typing does, so the `@` list, the mentions and the counter stay consistent.
    - It refuses the emoji when `length - selected + emoji.length > 500`, which turns the counter red.
- Only one popup is open at a time: opening the picker closes the `@` list, and the `@` list opening closes the
  picker.
- Esc closes the picker. While the picker is open, the textarea's and the picker's `keydown` handle Esc first: they
  close the picker and stop it from reaching the `mat-sidenav`, which would otherwise close the panel. The same Esc does
  not end an edit or a reply either. With the picker closed, Esc keeps its current meaning: it ends an edit or a reply,
  or closes the `@` list.
- Sending a message, or saving an edit, closes the picker. So does a click outside.
- The counter `N / 500` shows from 450 code units (`text.length`), in the secondary text colour, as in the Design
  artboard "EmojiLimite". It is red at 500 and after a refused emoji, until the text gets shorter. It applies the same
  way while writing, replying and editing.

### Messages of only emoji

- A pure function `isOnlyEmoji(text)` decides whether a message counts. It drops whitespace, splits what is left into
  graphemes with `Intl.Segmenter`, and requires one to three graphemes, each matching `/^\p{RGI_Emoji}$/v`.
    - A flag, a keycap `1️⃣`, a ZWJ family and a skin tone are single graphemes that match, so they show at double size.
    - A text-style `©` or `™` does not match, so it shows at the size of the text.
- The message item adds the `only-emoji` class, which sets twice the text's font size, as in the Design artboard
  "EmojiGrande". The rule applies live, in the history and after an edit. A reply's quote, the notices and the
  deleted placeholder keep the normal size.

### Content-Security-Policy

Meet sends none. The picker needs `style-src 'unsafe-inline'`, because its Shadow DOM uses `<style>` and inline styles
with computed values, so hashes cannot work. It does not need `worker-src`, `unsafe-eval` or `img-src`. It fails under
`require-trusted-types-for 'script'`, because it assigns `innerHTML` (issue nolanlawson/emoji-picker-element#401).
openvidu.io documents these needs on the webcomponent installation page and, for a policy in front of Meet, on the
advanced deployment page. No code change.

## Several replicas

Nothing is coordinated. Every replica serves the same static data from the same build, with the same `ETag`.

## Risks

- **IndexedDB.** The picker needs it, one database per language. In a private window where IndexedDB fails, the picker
  shows its error state; the input keeps working. The same holds when the data request fails. Favourites belong to
  the language's database, so they do not carry over after a change of language (decision 11).
- **Shared database on a host page.** In the webcomponent, the database lives on the host page's origin. A host page
  that uses `emoji-picker-element` itself with another data source for the same language would share it. This is
  unlikely; the picker re-downloads when the `ETag` differs. Such a page also shares the `emoji-picker` tag: whichever
  copy registers it first serves both, so the component creates the element by its tag and sets its properties, and
  shows `PANEL.CHAT.EMOJI_UNAVAILABLE` if it still cannot create it. The webcomponent page says so.
- **Library updates.** The library releases about four times a year. A data update ships with a Meet release, and each
  browser re-downloads it once because its `ETag` changes.
- **Webcomponent size.** It grows 15 KB with brotli even where nobody opens the picker. The user accepted this on
  2026-12-12.

## Files

- `meet-ce/frontend/package.json`, `pnpm-lock.yaml`, `meet-ce/frontend/.gitignore`,
  `meet-ce/frontend/scripts/copy-livekit-assets.mjs`.
- `shared-meet-components`:
    - `chat-emoji-picker/` (component, styles, spec);
    - `chat-panel.component.{ts,html,scss}`;
    - `chat.model.ts` (`isOnlyEmoji`);
    - `meeting-material-symbols.ts`;
    - `domains/meeting/lang/*.json` (`PANEL.CHAT.EMOJI`, `PANEL.CHAT.CHARACTERS_USED`).
- `meet-ce/backend/src/server.ts` (`exposedHeaders`), with an integration test of the header.
- `meet-ce/frontend/webcomponent`: nothing beyond its rebuild.
