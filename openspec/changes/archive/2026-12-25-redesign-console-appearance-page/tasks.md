# Tasks

Paths are under `meet-ce/frontend/projects/shared-meet-components/src/lib/` unless they start at the repository root. No typings change.

## 1. Theme rules

- [x] 1.1 Write `domains/console/utils/appearance-theme.utils.ts` with the pure functions of the design (defaults per base, hexadecimal check, color equality, picker color, colors after a change of base, theme to store). Verify with `appearance-theme.utils.spec.ts` beside it: the four forms and `red`, an empty string and `#12345` for the check; `#FFFFFF` equal to `#ffffff`; `#d6d6d6ff` giving `#d6d6d6` and `#abc` giving `#aabbcc` for the picker; a change from light to dark that keeps one custom color and replaces four; a theme to store named `default` with five colors.

## 2. Page

- [x] 2.1 Rewrite the state of `domains/console/pages/config/config.component.ts` on signals as the design describes, using the rules of 1.1, with the `loading`, `failed`, `ready` and `saving` states, the retry, the switch that returns to on when its save fails and the save action disabled while a color is invalid or a save is in flight. Verify with the end-to-end cases of 2.4.
- [x] 2.2 Add `domains/console/components/appearance-preview/`, the preview of a meeting drawn from the base and the five colors. It is not exported from the components barrel. Verify with the end-to-end cases of 2.4 that read its five colors.
- [x] 2.3 Redesign `config.component.html` and `.scss`: the switch, the two base choices, the five color controls (swatch with the native picker, name, description, hexadecimal field) beside the preview on a wide screen and stacked on a narrow one, the error with its retry action, and the two actions. Reword `CONFIG.COLOR_CUSTOMIZATION_DESC` to mention the hexadecimal field, delete the `CONFIG` keys no longer used and add the new texts, in the ten files of `domains/console/lang/` and any new icon to `domains/console/icons/console-material-symbols.ts`. Verify that `./meet.sh lint-frontend` passes and that the page has no horizontal scroll at 390 px wide.
- [x] 2.4 Update `meet-ce/frontend/e2e/console/appearance.test.ts` to the new controls, keeping its five cases, and add one case per new scenario of the delta spec: base named in Spanish, save pressed twice with the controls disabled meanwhile, save fails, switching off fails, brand color typed, color with transparency stored, invalid value, color picked with the picker, every color visible in the preview, preview after a color change, preview after a base change, invalid value kept on a change of base, reset clears an invalid value, reset with nothing stored, read fails then works. Verify by running the file on an isolated stack: `./meet.sh stack run <name> -- ./meet.sh test-e2e-console -- appearance.test.ts`.
- [x] 2.5 Record in this file the size of the chunk of the page and of the initial bundle before and after (`./meet.sh build --skip-install`, production build), and capture the page before and after in the same three states (switch off, light defaults, dark with brand colors) on a wide and a narrow screen.
    - Chunk of the page: 21,325 bytes before, 28,584 after (the preview and the hexadecimal fields). Initial bundle: 816.41 kB before, 816.46 kB after (180.34 and 180.30 kB transferred), the five icons of the preview.
- [x] 2.6 `./meet.sh verify` passes. Report the PRO build as not run when `meet-pro` is not cloned.

## 3. Release surfaces

- [x] 3.1 `CHANGELOG.md`, 3.11.0: under `Improved` > `UI`, one line, "**Room appearance:** The Configuration page previews the meeting with the chosen colors, takes each color as a hexadecimal value, transparency included, and offers the light and dark base as two choices." Under `Fixed` > `UI`, one line, "**Room appearance:** A theme that could not be read is no longer replaced by the defaults on save, and the custom design switch returns to on when turning it off fails."
- [x] 3.2 openvidu.io (`next`), `docs/meet/features/rooms/management.md`, Room Appearance: describe the base choices, the hexadecimal fields and the preview, and recapture the screenshot of the page with the `config` scene of the `meet-screenshots` skill, after making that scene turn the switch on before capturing. Report it as pending when the openvidu.io checkout is not available.

## Workflow follow-up

- Archive the change inside the pull request that implements it, then run `./meet.sh verify --only openspec --all`.
