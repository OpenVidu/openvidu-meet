# Proposal

## Decisions

| #   | Decision                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Taken by                                                                    | When       |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- | ---------- |
| 1   | Redesign the room wizard following the "Wizard redesign" page of the design canvas (https://claude.ai/artifact/VaBpTcxtmEa3izLgP4o8aV), keeping the console's current colors, typography and components: modernize, do not restyle.                                                                                                                                                                                                                                                                    | User (request)                                                              | 2026-12-18 |
| 2   | The recording and broadcast "Format & quality" section shown in the canvas is out of this change; it becomes a later change of its own.                                                                                                                                                                                                                                                                                                                                                                | User (request)                                                              | 2026-12-18 |
| 3   | Scope: a new wizard shell for all the steps (step navigation, page scroll, fixed action bar, tablet and mobile layouts). The content of each step stays as it is, except the recording trigger.                                                                                                                                                                                                                                                                                                        | User (round 1, question 1)                                                  | 2026-12-18 |
| 4   | Each step in the step navigation shows a short summary of its current settings.                                                                                                                                                                                                                                                                                                                                                                                                                        | User (round 1, question 2)                                                  | 2026-12-18 |
| 5   | The recording trigger is chosen from option cards showing the four choices with their explanation, instead of a dropdown.                                                                                                                                                                                                                                                                                                                                                                              | User (round 1, question 3)                                                  | 2026-12-18 |
| 6   | On mobile, the wizard shows "Step N of 4" with a progress bar; tapping it opens a sheet with every step and its summary. A bar fixed at the bottom holds the actions.                                                                                                                                                                                                                                                                                                                                  | User (round 1, question 4)                                                  | 2026-12-18 |
| 7   | Summary of each step: Room Details, the room name (or "No name") and the auto-deletion date when set; Meeting, the participant limit ("Up to N people" or "No participant limit") and the duration limit ("N min" or "No time limit"); Recording, "Off" or "On" with the trigger and the layout; Live broadcast, "Off" or the number of destinations with the layout; Room Access, "Locked" when the room is locked and which anonymous links are enabled.                                             | User (round 2, question 1)                                                  | 2026-12-18 |
| 8   | A step with a validation warning shows the warning icon and, in place of its summary, the short reason (for example "Trigger unreachable", "Add a destination").                                                                                                                                                                                                                                                                                                                                       | User (round 2, question 2)                                                  | 2026-12-18 |
| 9   | The change is implemented in the main checkout, without a worktree.                                                                                                                                                                                                                                                                                                                                                                                                                                    | User (request)                                                              | 2026-12-18 |
| 10  | A new "Save and Finish" action creates the room, or saves the edited room, from any step with the values entered so far and the defaults of the steps not visited (the room's current settings when editing). It is offered when creating and when editing, hidden on the last step (where Finish does the same) and disabled whenever Finish is.                                                                                                                                                      | User (spec review round 1 question, and its follow-up: modes and last step) | 2026-12-18 |
| 11  | Below 1200 px (tablet and mobile) the wizard uses the "Step N of 4" header with the progress bar and the "All steps" sheet; there is no horizontal strip of steps.                                                                                                                                                                                                                                                                                                                                     | User (change review question)                                               | 2026-12-18 |
| 12  | Polish from the design canvas ("Pulido v2"): the wizard header stays fixed at the top and condenses to one line on scroll; the step is drawn on the page without a card; the actions sit in an opaque full-width bar; Back to simple mode or Cancel moves to the header (an icon button on phones) and leaves the action bar and the steps sheet.                                                                                                                                                      | User (design review)                                                        | 2026-12-18 |
| 13  | While Save and Finish or Finish is disabled, the action bar shows the first blocking reason (by the existing precedence) as a link that opens the step and focuses the control that resolves it; on phones it is a full-width strip above the buttons, and the step progress marks the step with the warning.                                                                                                                                                                                          | User (design canvas, proposal 2)                                            | 2026-12-18 |
| 14  | The Room Details step goes away; the wizard has four steps (Meeting, Recording, Live broadcast, Room Access). The room name is edited inline in the wizard header, and a "Room settings" chip there opens the auto-deletion date and its two policies (a popover; a bottom sheet on phones). Both are room properties, not meeting ones, so neither goes into a step. In edit mode they are shown read-only, since editing saves neither (unchanged). Replaces the Room Details summary of decision 7. | User (design canvas, proposal 3 v2, option A)                               | 2026-12-18 |

No question about a public contract or the architecture is open: the change touches the console UI only.

## Why

The room wizard confines each step to a card with its own scroll bar under a fixed stepper, so long
steps such as Meeting or Room Access are read through a small window, and the stepper only names the
steps: reviewing a room means opening each one. The redesign lets the page scroll, keeps the actions
always in reach and turns the step list into an overview of the room, on desktop, tablet and mobile.

## What Changes

- The step navigation shows, under each step, a summary of its settings, or the reason of its
  validation warning.
- The wizard content scrolls with the page instead of inside a card; the header (title, and
  Back to simple mode or Cancel) stays fixed at the top and the action bar (Previous, Save and Finish,
  Next or Finish) at the bottom of the viewport.
- A new Save and Finish action creates or saves the room from any step but the last.
- On desktop the step navigation is a vertical list beside the content; on tablet and mobile a
  "Step N of 4" header with a progress bar that opens a sheet with
  every step.
- The Recording step offers the four recording triggers as option cards with their descriptions.
- Validation, dependent settings and what each step configures do not change; edit mode gains Save and Finish.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `rooms`: adds requirements for the wizard's step overview (a summary or a warning reason per
  step, reachable on every screen size, with the actions always visible), for Save and Finish, and
  for the recording trigger shown as visible options.

## Impact

- Console UI only: the room wizard page, its step navigation and the Recording step of
  `shared-meet-components`. Its translations gain the summary and warning texts in every language.
- No public contract changes: REST API, webhooks, embedded API, room config and permissions stay as
  they are. No persisted data, no new dependency. PRO adds recording layouts through
  `RECORDING_LAYOUT_OPTIONS`; the Recording summary names the layout by the title of the option the
  step offers, so those layouts show their own title and the seam stays as it is. The step indicator
  and the wizard state service are public exports of the library; PRO uses neither today.
- openvidu.io: `docs/meet/features/rooms/management.md` gains a sentence on Save and Finish. Its
  wizard video and screenshots, the wizard video of `docs/meet/index.md`, and the room wizard images
  of `features/recordings/configuration.md` and of the meeting feature pages (configuration, chat,
  end-to-end encryption, live captions, raise hand, reactions, virtual background, locked room,
  live broadcast) show the old layout and are recaptured with the `meet-docs-sync` skill.

## Assumptions

- The wording of the summaries, in English: "No name", "Deleted on <date>"; "Up to N people" or "No participant limit", "N min" or "No time limit"; "Off" or "On · <trigger> · <layout>" with the trigger titles of the step and the layout title the layout picker shows; "Off" or "N destinations · <layout>" (singular for one destination and one person); "Locked · " before "Moderator and speaker links", "Moderator link", "Speaker link" or "No anonymous links". Parts joined by " · ".
- The page header reads "Create room" or "Edit room" above the existing subtitle.
- Summary and warning texts are short English strings with their translations in the ten console
  languages.
- The step navigation keeps today's free navigation between steps and the current 1200 px
  breakpoint.
- Dark theme follows the existing theme tokens; no new color is introduced.
