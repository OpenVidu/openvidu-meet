## MODIFIED Requirements

### Requirement: User account validation

The server SHALL answer `422`, listing each offending field, to a `userCreate` whose `userId` is not 5 to 20 characters of lowercase letters, digits and underscores or is `meeting`, a reserved word of the chat, whose name is empty or longer than 50 characters, whose password is shorter than 5 characters, or whose role is missing.

#### Scenario: Uppercase user ID

- **WHEN** an administrator calls `userCreate` with `userId` `Alice_Smith`
- **THEN** the server answers `422` naming `userId`

#### Scenario: Short password

- **WHEN** an administrator calls `userCreate` with a 4-character password
- **THEN** the server answers `422` naming `password`

#### Scenario: Reserved user ID

- **WHEN** an administrator calls `userCreate` with `userId` `meeting`
- **THEN** the server answers `422` naming `userId` and no account is created

#### Scenario: Existing account with the reserved ID

- **GIVEN** an account with `userId` `meeting` created by an earlier version of Meet
- **WHEN** it signs in after the upgrade
- **THEN** it signs in as before
