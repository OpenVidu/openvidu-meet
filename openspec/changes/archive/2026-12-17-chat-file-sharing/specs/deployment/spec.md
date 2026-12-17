# deployment Delta

## MODIFIED Requirements

### Requirement: Request body limit

The server SHALL reject a request body larger than 100 kB, on any endpoint and on `/livekit/webhook` but the upload of a chat file, whose limit `chat-files` sets, with `413` and a JSON body naming the limit, and SHALL reject a malformed JSON body with `400`.

#### Scenario: Oversized body

- **WHEN** a client sends a 200 kB JSON body to `roomCreate`
- **THEN** the server answers `413` with `error` `Payload Too Large`

#### Scenario: Malformed JSON

- **WHEN** a client sends `{"roomName":` to `roomCreate`
- **THEN** the server answers `400` with `error` `Bad Request`

### Requirement: Storage provider selection

Meet SHALL use the object storage selected by `MEET_BLOB_STORAGE_MODE`: `s3` (default, any S3-compatible service), `gcs` (Google Cloud Storage) or `abs` (Azure Blob Storage). It SHALL use the bucket `MEET_S3_BUCKET` (S3 and GCS, default `openvidu-appdata`) or the container `MEET_AZURE_CONTAINER_NAME` (ABS, default `openvidu-appdata`), under the prefix `MEET_S3_SUBBUCKET` or `MEET_AZURE_SUBCONTAINER_NAME` (default `openvidu-meet`), where recordings and chat files are written and read.

#### Scenario: Google Cloud Storage reuses the S3 bucket variables

- **GIVEN** `MEET_BLOB_STORAGE_MODE=gcs` and `MEET_S3_BUCKET=my-bucket`
- **WHEN** Meet reads a recording file
- **THEN** it reads it from the GCS bucket `my-bucket` under the `openvidu-meet` prefix

#### Scenario: Azure recordings under the Azure prefix

- **GIVEN** `MEET_BLOB_STORAGE_MODE=abs`, `MEET_AZURE_SUBCONTAINER_NAME=meet-recordings` and `MEET_S3_SUBBUCKET` left at its default
- **WHEN** a recording completes
- **THEN** its file is written under the `meet-recordings` prefix of the container
- **AND** `recordingGetMedia` serves it

#### Scenario: Prefix that begins the recordings path

- **GIVEN** `MEET_S3_SUBBUCKET=rec`
- **WHEN** a recording completes
- **THEN** its file is written under the `rec` prefix of the bucket
- **AND** `recordingGetMedia` serves it

### Requirement: Scheduled tasks run once per cluster

Each run of a scheduled task (clean-up and consistency sweeps owned by `rooms`, `meetings`, `recordings` and `chat-files`) SHALL be executed by one replica only; the other replicas SHALL skip that run. Every replica SHALL attempt one run when it starts. A replica SHALL pause its scheduled tasks while Redis is unreachable and resume them when Redis is back.

#### Scenario: Two replicas share a schedule

- **GIVEN** two replicas running the same hourly task
- **WHEN** the hour comes
- **THEN** exactly one replica executes the task and the other skips it

#### Scenario: Redis outage

- **GIVEN** a replica loses its Redis connection
- **WHEN** a scheduled run comes due during the outage
- **THEN** the replica does not run it
- **AND** it resumes its schedule once Redis reconnects
