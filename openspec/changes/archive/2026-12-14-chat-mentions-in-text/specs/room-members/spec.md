## MODIFIED Requirements

### Requirement: Adding a member

The server SHALL add a member to a room through `roomAddMember` as either a user, named by `userId`, or an identified guest, named by `name`, never both and never neither, with a `baseRole` of `moderator` or `speaker` and optional `customPermissions`, answering `201` with the member and a `Location` header that points to it.

#### Scenario: Add an identified guest

- **GIVEN** a room the caller manages
- **WHEN** the caller calls `roomAddMember` with `name` "Alice Smith" and `baseRole` `speaker`
- **THEN** the server answers `201` with a member of `type` `identified_guest` named "Alice Smith"
- **AND** the `Location` header is the member's URL, ending with `/api/v1/rooms/{roomId}/members/{memberId}`

#### Scenario: Both identities or none

- **WHEN** the request carries both `userId` and `name`, or neither of them
- **THEN** the server answers `422` and adds no member

#### Scenario: Invalid fields

- **WHEN** `name` is empty, longer than 50 characters or `meeting` in any case, a reserved word of the chat, `userId` holds characters other than lowercase letters, digits and underscores, or `baseRole` is missing or unknown
- **THEN** the server answers `422`

#### Scenario: Room does not exist

- **WHEN** the caller adds a member to a room that does not exist
- **THEN** the server answers `404`

#### Scenario: Reserved name

- **GIVEN** a room the caller manages
- **WHEN** the caller calls `roomAddMember` with `name` "Meeting" and `baseRole` `speaker`
- **THEN** the server answers `422` naming `name` and adds no member
