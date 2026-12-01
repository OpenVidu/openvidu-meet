# Design

`meet-ce/backend/src/server.ts` adds `Content-Disposition` to the CORS `exposedHeaders` (`['RateLimit',
'Content-Disposition']`). The library's `RecordingService`, in the cross-origin download (the `fetch` and blob
path the element uses), reads the name from that header (`filename*` first, then `filename`), falling back to
today's name. Nothing is stored and no replica coordinates, so several Meet replicas behave the same.

The ZIP download (`recordingBulkDownload`) stays a link the browser follows; it saves the file under the server's
`Content-Disposition` on its own, so it does not change.
