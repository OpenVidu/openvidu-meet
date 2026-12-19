# Design

## Approach

Frontend only, in `shared-meet-components` (`domains/rooms`). No typings, backend or contract work,
and no architecture decision: the step summaries are derived in the browser from the wizard state.

- **Summaries.** `RoomWizardStateService` gains a computed map, keyed by step id, of each step's
  summary or warning reason (translation key and parameters). It derives them from `roomOptions()`,
  which each step writes on `valueChanges`, and reads each step's `formGroup.invalid` inside the same
  computed, so the overview follows every edit. Warning reasons in order of precedence: "Trigger
  unreachable" (`recordingAutoStartUnreachable`, on Meeting and Recording), "Add a destination"
  (`destinationsRequired`), then `ROOMS.WIZARD.INVALID_FIELDS`. Counts use the plural syntax the
  translation engine already supports (`{count, plural, one {...} other {...}}`). The Recording
  summary names the layout by the `titleKey` of the selected option of `RECORDING_LAYOUT_OPTIONS`.
- **Step navigation.** `ov-step-indicator` stops wrapping `mat-stepper` and renders the steps itself
  as buttons (`id="wizard-step-<stepId>"`, number or edit icon, label, summary or warning reason,
  `aria-current="step"` on the active one). Its two layouts switch at today's 1200 px breakpoint:
  vertical list beside the content (>= 1200 px) and, below it (tablet and phone), a "Step N of 4" header with a progress bar that opens a `MatBottomSheet` (Angular Material,
  already a dependency) with the same list. A `summaries` input keyed by step id replaces `stepWarnings`; `stepClick`
  stays.
- **Page scroll and shell.** `room-wizard.component.scss` drops the fixed heights and the inner
  `overflow-y` of `.step-content`, and the card: the step is drawn on the page background, at most
  760 px wide, its sections apart by dividers, under a "Step N of 4" eyebrow, the step title and its
  description. The console content area (`mat-sidenav-content#main-content`) scrolls; the step-change
  effect scrolls it back to the top of the wizard. The header ("Create room" or "Edit room",
  `ROOMS.WIZARD.TITLE_CREATE`/`TITLE_EDIT`, a breadcrumb back to Rooms, the subtitle, and Back to
  simple mode or Cancel) is `position: sticky; top: 0` on the surface color and condenses to one
  56 px line with a thin shadow once the page scrolls. The actions are a `position: sticky; bottom: 0`
  full-width bar on the surface color with a top border, whose shadow shows while content lies
  under it. Below 1200 px the step progress header sits inside the sticky header; on phones the exit
  action is an icon button.
- **Save and Finish.** `getNavigationConfig()` sets `showSkipAndFinish` on every step but the last,
  with the label `ROOMS.WIZARD.SAVE_AND_FINISH`; `ov-wizard-nav` already renders
  `#wizard-quick-create-btn` with `disableFinish`, and its click runs the same finish as the last
  step (create, or update in edit mode). The stale "not used" comment goes.
- **Recording trigger.** The `mat-select` of `recording-config` becomes a radio group of option cards
  styled like `ov-layout-picker` (tile, selected ring, focus outline), bound to the same `trigger`
  control, each with `id="recording-trigger-<value>"`.
- **Styles.** Existing tokens and mixins only (`ov-settings-rows`, `ov-section-card`, theme tokens),
  so light and dark themes follow without new colors.

The section and button ids the e2e suites use stay; the step buttons get `wizard-step-<stepId>`.

## Files

- `domains/rooms/services/wizard-state.service.ts` (+ spec): summaries, warning reasons, Save and
  Finish in the navigation config.
- `domains/rooms/components/step-indicator/*`: list, strip, mobile header and sheet.
- `domains/rooms/components/wizard-nav/*`: Save and Finish label and action.
- `domains/rooms/pages/room-wizard/room-wizard.component.{html,scss,ts}`: sticky header, page scroll,
  action bar, no card, scroll-to-top on step change.
- `domains/rooms/pages/room-wizard/steps/recording-config/*`: trigger option cards.
- `domains/rooms/lang/*.json` (ten languages): summary, warning, title and action texts.
- `meet-ce/frontend/e2e/console/room-wizard.test.ts`; `.claude/skills/meet-screenshots/capture.mjs`
  and `SKILL.md`, `.claude/skills/meet-videos/record.mjs`: new step and trigger selectors.

## Replicas

Not affected: nothing runs on the server.

## Room settings in the header (decision 14)

The name and the auto-deletion settings leave the steps: they describe the room, not its meetings. The
header title becomes "Create room · <name ✎>", an inline field (Enter or blur keeps, Esc reverts, empty
falls back to "Room"), still editable on the condensed line. Under it, "Room settings:" and a chip
("Auto-deletion: Never" or "Deletes <date> · <time>") open a popover (`CdkOverlay`/`MatMenu`-like panel;
a `MatBottomSheet` on phones) with date, time and the two policies in plain words, "Never delete" and
"Done"; "Done" stays disabled while the date is less than an hour ahead, so the wizard never holds an
invalid date. `RoomWizardStateService` keeps the same form values; only the place that edits them moves.
The existing room-details component is split into the header field and the panel and its step removed.

The "Step N of 4" eyebrow above each step title goes away too: the step list (wide) and the progress header
(narrow) already show where the user is.
