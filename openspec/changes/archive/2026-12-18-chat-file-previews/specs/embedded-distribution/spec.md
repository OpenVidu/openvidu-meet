# embedded-distribution Delta

## MODIFIED Requirements

### Requirement: Cross-origin requests to the Meet server

The server SHALL answer cross-origin requests with the origin configured in `SERVER_CORS_ORIGIN`, every origin (`*`) by default, so that the element running on a host page can call it. It SHALL expose the response headers `RateLimit`, `Content-Disposition`, `ETag`, `Content-Range`, `Accept-Ranges` and `Content-Length` to that origin, a download made by the element SHALL be saved with the file name the server gives in `Content-Disposition`, and the element SHALL be able to revalidate what it fetched with that `ETag` and read a file in parts.

#### Scenario: Default configuration

- **GIVEN** `SERVER_CORS_ORIGIN` is not set
- **WHEN** the element on `https://app.example.com` calls the Meet server on `https://meet.example.com`
- **THEN** the answers allow that origin and the element works

#### Scenario: Restricted origin

- **GIVEN** `SERVER_CORS_ORIGIN=https://app.example.com`
- **WHEN** a page on `https://other.example.com` embeds the element pointing at that Meet server
- **THEN** the browser blocks the element's requests, while the element on `https://app.example.com` works

#### Scenario: Download from another origin

- **GIVEN** the element on `https://app.example.com` showing, through `recording-url`, a recording of the Meet server on `https://meet.example.com` whose link grants download
- **WHEN** the viewer downloads it
- **THEN** `recordingDownload` exposes its `Content-Disposition` to `https://app.example.com`, and the file is saved with the name it gives

#### Scenario: Revalidating from another origin

- **GIVEN** the element on `https://app.example.com` that fetched a static file of the Meet server on `https://meet.example.com`
- **WHEN** it reads the answer
- **THEN** the `ETag` of the answer is exposed to `https://app.example.com`, and a request with that value in `If-None-Match` is answered `304` without a body

#### Scenario: Part of a file from another origin

- **GIVEN** the element on `https://app.example.com` in a meeting of the Meet server on `https://meet.example.com`
- **WHEN** it asks `fileDownload` for a part of a file with `Range`
- **THEN** the `Content-Range`, `Accept-Ranges` and `Content-Length` of the answer are exposed to `https://app.example.com`
