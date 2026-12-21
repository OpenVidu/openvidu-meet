## MODIFIED Requirements

### Requirement: Public URLs without MEET_BASE_URL

When `MEET_BASE_URL` is unset, a URL Meet builds while answering a request SHALL use the scheme and host that request was addressed to, and a URL built outside any request (webhook payloads, scheduled tasks) SHALL use `http://localhost:<SERVER_PORT>`, both followed by the base path. The link of the notice of a finished recording (`meeting-chat`), built outside any request, SHALL instead be the path alone, starting with the base path.

#### Scenario: URL follows the requested host

- **GIVEN** `MEET_BASE_URL` is unset
- **WHEN** a client calls `roomGet` on `https://meet.example.com/meet/api/v1/rooms/{roomId}` through a trusted proxy
- **THEN** the room's access URLs start with `https://meet.example.com/meet/`

#### Scenario: Concurrent requests to different hosts

- **GIVEN** `MEET_BASE_URL` is unset
- **WHEN** concurrent requests for rooms arrive addressed to the hosts `h1.test` and `h2.test`
- **THEN** each response carries access URLs on the host its own request was addressed to

#### Scenario: Notice of a finished recording without MEET_BASE_URL

- **GIVEN** `MEET_BASE_URL` is unset and `MEET_BASE_PATH` is `/meet`
- **WHEN** a recording ends `complete` during its meeting
- **THEN** the notice reads `Recording finished: /meet/recording/<recordingId>`
- **AND** with `MEET_BASE_URL=https://example.com` it reads `Recording finished: https://example.com/meet/recording/<recordingId>`
