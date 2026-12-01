---
name: feature-deck
description: Build or update the definition deck of a Meet feature, the high-level spec where the user and the team decide each phase before any OpenSpec change exists. Use when a new feature starts, when its slides, mockups, public API, competitors, architecture, performance, external blockers, trade-offs or phase status have to be written or brought up to date (for example "haz las slides de esta funcionalidad", "actualiza el estado de la fase 1 en las slides"), and before `/opsx:propose` for a feature that has no deck yet.
---

# Feature definition deck

A feature is defined and decided in its deck before anything else. The deck is where the user and the
team look at the screens, the public contract and the architecture, and where every open question is
answered. The OpenSpec change is written afterwards from what the deck decided: a feature without a
deck gets no OpenSpec change, and the proposal's "Decisions" section cites the slide where each
decision was taken.

## The deck

- One Artifact of the Slides type per feature, holding all its phases. Find it first
  (`Artifact` `list` with the Slides type, or the link the user gives) and read it before changing
  anything; start a new one only for a new feature (`Artifact` `quickstart` with intent `slides`).
- The text is in Spanish and says what a person notices, not how it is built, except in the
  architecture part. Never write the em dash.
- **One idea per slide.** Each requirement, each decision taken and each question to decide gets its
  own slide: a short headline and one sentence in large type (`.one`, 44 px). Two points on a slide
  at the very most (`.pt` with `.pt-k` and `.one-s`), never a list. Several slides with one point each
  are better than one slide full of points: the reader is not swamped and the type fills the space.
  A screen with five things to say is five slides of the same screen, each mockup in the state its
  sentence describes: the option the slide explains is the one selected, the toggle it talks about
  is on or off as the text says, the label or message it names is the one shown and outlined. A
  mockup never repeats one fixed state across slides that explain different options. Each state is
  rendered from the validated Design artboard, changing only its state and content (a radio, a
  toggle, a label, a crop on the element the slide is about); never new styles or hand-made HTML
  mockups. A state the design does not cover gets a red "Por decidir" note asking for its design.
- Decided things are written as plain statements of what the feature does, never as a decision card
  and never saying who decided; that goes to the OpenSpec proposal.
- Each open question is a slide of its own, next to what it is about (the mockup or the code), with
  the question as headline and a red note holding its context and the recommended answer:

    ```html
    <div class="note note-risk ask">
    	<p class="note-k note-k-risk">Por decidir</p>
    	<p class="note-p">The context, and the recommendation.</p>
    </div>
    ```

    When the user answers, the slide becomes one with the answer as a plain statement.

- Eyebrow `Fase N · <Sección> · i de n`, footer `<Feature> · Fase N`, and in `deck.json` one section
  per phase and part, keyed `fase-N-<parte>` (`portada`, `pantallas`, `api`, `arquitectura`,
  `bloqueos`, `estado`). The deck "Chat · Fases 1 a 5"
  (https://claude.ai/artifact/8ByHiR1SemS4M2sWGWdCC4) is the reference for layout and classes.

## Every phase, in this order

The feature is split into phases, and every phase has the same six parts. A part with nothing yet
keeps one slide that says "Pendiente" and what will go there, so the gap shows.

1. **Portada.** A cover with the phase's name and, in one sentence, what it aims to achieve; then a
   slide with where the phase fits among the others and what it includes, at the highest level.
2. **Pantallas.** The screens and aspects of the interface the phase touches (for example the room
   wizard, the meeting panel, a dialog): the mockup on one side and, on the other, one thing that
   matters about it (a behavior, a default, a limit, who can use it), one slide per thing, and one
   slide per open question about that screen. The mockups come from a design made first with the Design type
   (`Artifact` `quickstart` with intent `design`); that design is what gets implemented, so the slides
   show it and never screenshots of the app.
3. **API pública.** What an integrator sees: REST endpoints, webhooks, commands and events of the
   webcomponent and the iframe, room config fields, permissions and the integration mode, each with
   its shape in a code block and one or two of its rules beside it, one slide per open contract
   question. The
   part ends with one slide on the competitors (Jitsi, BigBlueButton, plugNmeet, Whereby): how each
   handles the feature and whether it has an API, webhooks, commands or events for it, with the
   versions studied and one line of reading for the team.
4. **Arquitectura.** How it is built, in full-width diagrams (inline SVG) that someone new can follow
   without asking: where each piece runs (browsers, LiveKit, every Meet replica, the database), how
   data travels between them as numbered steps on lanes, and when each piece comes in (who joins
   when, on which event). One diagram per question: the pieces, when a server-side piece joins, the
   journey of one piece of data, what someone who joins reads. Then what the database stores and how
   it scales over several replicas. One slide on performance with the measured numbers as large
   figures ("Pendiente" until there are measurements). When two approaches compete, a slide compares
   them with data so the choice is made on it.
5. **Bloqueos y concesiones.** Bugs of LiveKit or any other component, found along the way, that block
   the phase, never bugs of Meet: each with its issue or pull request and state, what it breaks, how
   Meet works around it meanwhile and what unblocks it. Then the trade-offs the implementation
   accepted (for example a larger Docker image, a network requirement, a case where data can be
   lost), each with what it costs and why it was accepted. One slide each.
6. **Estado.** The summary of the phase: a table with each OpenSpec change of the phase and its stage
   (proposal and spec, spec review, implementation, tests and code review, CHANGELOG and openvidu.io,
   archived), and a slide with what is left to close the phase. It is updated each time a stage
   changes, so the deck can be followed without asking.

## From the deck to OpenSpec

1. The phase's screens are designed, its six parts written and published.
2. The user and the team answer the open questions; each answer replaces its slide.
3. When a phase has no open question left, `/opsx:propose` writes its OpenSpec change from the deck: every
   decision of the proposal cites the slide it comes from, and a question the deck leaves open is asked
   before writing, as `openspec/config.yaml` says.
4. From then on the "Estado" part follows the change through its stages until it is archived.
