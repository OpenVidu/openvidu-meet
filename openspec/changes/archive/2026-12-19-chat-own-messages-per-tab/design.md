# Design

`ChatHistoryService.rememberSent` and `sentMessages` read and write the `chatSent-<roomId>` record through `BrowserStorageService` with the `'session'` area, the per-tab area the service already offers, instead of the default `'local'`. The record keeps its shape and still resets on a new meeting. The server does not change, so several replicas are unaffected. A record already in the local area of a browser is left unread; it is of an earlier meeting by the time this ships.
