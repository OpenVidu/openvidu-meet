## MODIFIED Requirements

### Requirement: Storage provider selection
Meet SHALL use the object storage selected by `MEET_BLOB_STORAGE_MODE`: `s3` (default, any S3-compatible service), `gcs` (Google Cloud Storage) or `abs` (Azure Blob Storage), ignoring letter case and surrounding spaces; any other non-empty value SHALL abort startup naming the variable. It SHALL use the bucket `MEET_S3_BUCKET` (S3 and GCS, default `openvidu-appdata`) or the container `MEET_AZURE_CONTAINER_NAME` (ABS, default `openvidu-appdata`), under the prefix `MEET_S3_SUBBUCKET` or `MEET_AZURE_SUBCONTAINER_NAME` (default `openvidu-meet`).

#### Scenario: Google Cloud Storage reuses the S3 bucket variables
- **GIVEN** `MEET_BLOB_STORAGE_MODE=gcs` and `MEET_S3_BUCKET=my-bucket`
- **WHEN** Meet reads a recording file
- **THEN** it reads it from the GCS bucket `my-bucket` under the `openvidu-meet` prefix

#### Scenario: Value in another case
- **GIVEN** `MEET_BLOB_STORAGE_MODE=GCS`
- **WHEN** Meet starts
- **THEN** it uses Google Cloud Storage

#### Scenario: Unknown value
- **GIVEN** `MEET_BLOB_STORAGE_MODE=gsc`
- **WHEN** Meet starts
- **THEN** it logs that `MEET_BLOB_STORAGE_MODE` must be `s3`, `gcs` or `abs` and exits with a non-zero status, without serving

#### Scenario: Unset value
- **GIVEN** `MEET_BLOB_STORAGE_MODE` is unset or empty
- **WHEN** Meet starts
- **THEN** it uses S3 storage
