# Spec Delta

## MODIFIED Requirements

### Requirement: Room detail keeps its tab in the URL

The console room detail page SHALL keep the selected tab (recordings, room members or shared files) in the URL query string, so that a reload or a return from another page opens the same tab.

#### Scenario: Returning to the members tab

- **GIVEN** a room manager on the Room Members tab of a room
- **WHEN** they open a member's edit page and go back
- **THEN** the Room Members tab is selected

#### Scenario: Reloading on the shared files tab

- **GIVEN** a room manager on the Shared files tab of a room
- **WHEN** they reload the page
- **THEN** the Shared files tab is selected
