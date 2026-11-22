# Matrix adapter

Status: contract. Scope: map the Matrix Client-Server API onto the messaging core.

- Incremental sync only; the sync token is carried forward, and messages are deduped on `origin_server_ts`.
- Known limitation: two messages in the same millisecond in one room collapse into one update id.
- The bot's own echoes and non-text messages are ignored.
- **Real-connection verification: not performed.** The suite runs against a local mock homeserver.
- The access token comes from `MATRIX_ACCESS_TOKEN` and is never logged.
