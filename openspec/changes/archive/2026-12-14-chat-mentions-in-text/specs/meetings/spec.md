## MODIFIED Requirements

### Requirement: Unique participant names

Within a meeting, display names SHALL be unique ignoring case. A requested name already in use SHALL be given the smallest free numeric suffix (`Ana_1`, then `Ana_2`); a requested name ending in `_<number>` SHALL be suffixed from its base, never stacked (`Ana_1` taken gives `Ana_2`, not `Ana_1_1`). In a room without end-to-end encryption, whose names the server reads, the name `meeting`, in any case, SHALL always count as in use, since `@meeting` mentions the whole meeting in the chat. The assigned name SHALL be the one shown and reported everywhere.

#### Scenario: Duplicate name

- **GIVEN** a meeting where "Ana" is present
- **WHEN** another participant joins as "ana"
- **THEN** they are named "ana_1"

#### Scenario: Name with a numeric suffix

- **GIVEN** a meeting where "Ana" and "Ana_1" are present
- **WHEN** another participant joins as "Ana_1"
- **THEN** they are named "Ana_2"

#### Scenario: Reserved name

- **GIVEN** a meeting of a room without end-to-end encryption and without any "Meeting_1"
- **WHEN** a participant joins as "Meeting", or a user or member named "meeting" joins
- **THEN** they are named "Meeting_1", or "meeting_1"
