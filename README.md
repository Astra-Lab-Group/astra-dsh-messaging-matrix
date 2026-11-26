# astra-dsh-messaging-matrix

The Matrix adapter for Astra Harness messaging: Client-Server API over an HTTP `/sync` loop, one of the platform adapters
that feed `astra-dsh-messaging-core` and ship its outbound messages back. Official channel
only — personal-account automation does not enter the distribution.

The credential comes from `MATRIX_ACCESS_TOKEN` in the environment; a missing token fails the adapter's
load with a named error rather than starting a half-configured bot. Real-connection
verification is part of the contract and is currently **not verified**.

Toolchain: `guix shell -m ../astra-harness/.guix/manifest.scm`. Contract: `docs/design/main.md`.
