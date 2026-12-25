# Design

No architecture decision is taken: the change stays in the console domain of the frontend library, adds no dependency and stores nothing new.

## Approach

The page today keeps a reactive form, a copy of the loaded value, the last base theme and a flag that stops its own `valueChanges` handler from looping, and it compares two `JSON.stringify` strings on every change. That state becomes signals with derived values, and the rules move out of the component:

- **Theme rules** (`domains/console/utils/appearance-theme.utils.ts`, internal to the console domain): pure functions with a Karma spec.
    - the default colors of each base, read from `MEETING_LIGHT_THEME` and `MEETING_DARK_THEME`, imported from their model file instead of the barrel of the meeting components;
    - whether a string is one of the four hexadecimal forms, with the same expression the backend uses;
    - whether two colors are the same, ignoring case;
    - the `#rrggbb` a browser picker can hold for any of the four forms;
    - the colors after a change of base: each one equal to the previous base's default becomes the new base's default;
    - the theme to store from the form.
- **Page state** (`ConfigComponent`): signals for the stored theme, the switch, the base and the five colors as typed; computed values for the valid colors, whether the form differs from the stored theme, whether a color differs, and whether saving is allowed; one `status` signal (`loading`, `failed`, `ready`, `saving`). A change of base is handled where it happens, in the event of the choice, so there is no subscription, no flag and no string comparison. Template bindings read signals instead of calling methods on every check.
- **Color control**: the swatch is a label around the native `<input type="color">`, so the browser opens the picker without the page looking the input up by id or forwarding clicks. The hexadecimal field is a Material form field next to it.
- **Preview** (`domains/console/components/appearance-preview/`): a component with two inputs, the base and the five colors. It draws the meeting with plain elements and CSS custom properties set on its host, taking the text colors from the base's defaults. It paints the secondary color on the name label of each participant tile and behind the toolbar's logo, as the meeting does; the tiles keep the meeting's fixed dark background. It imports nothing from the meeting domain but the two theme constants. It is not exported from the components barrel.
- **Failures**: a failed read sets `status` to `failed`, which renders the error and the retry action instead of the form. Turning the switch off saves the stored theme with `enabled` `false` through the same "theme to store" rule, so it is named `default` and complete; on failure the form is set back from the stored theme. What a save stores is what it sent, never the form as it is when the answer arrives.

The base choice is a Material button toggle group or a radio group styled as two cards, whichever keeps the radio semantics with the least styling; the labels are new keys in the ten `lang/` files of the console.

## Replicas

The page reads and writes through the existing operations. Nothing is shared between replicas beyond what they already store.

## Cost

The chunk of the page is 21 kB today. The task that redesigns it records its size before and after, and what the initial bundle gains or loses, so the preview and the import change are measured and not assumed.

## Files

- `domains/console/pages/config/config.component.{ts,html,scss}`
- `domains/console/components/appearance-preview/` (new)
- `domains/console/utils/appearance-theme.utils.ts` and its spec (new)
- `domains/console/lang/*.json`, `domains/console/icons/console-material-symbols.ts`
- `meet-ce/frontend/e2e/console/appearance.test.ts`
- `CHANGELOG.md`
