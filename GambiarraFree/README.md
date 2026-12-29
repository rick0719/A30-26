# GambiarraFree — Windows distribution package

Product version inspected: 6.0.0

This package was assembled from the local Windows installation and installer files supplied by the project owner. It includes the main application executable, installer executables found in Downloads, the installed launcher and dependency files, and the engine files.

## Contents

- `application/` — main GambiarraFree executable.
- `installers/` — setup installers found on the owner's machine.
- `installed/` — installed launcher and Whisper/ggml runtime files.
- `engine/` — OpenCode CLI, Tor runtime data, curl-impersonate, and engine integrity manifests.
- `checksums/SHA256SUMS.txt` — SHA-256 checksums for packaged files.

## Privacy exclusions

The live WebView2 profile and user state were deliberately excluded. No browser cookies, VPN tokens, sessions, local storage, IndexedDB, history, caches, crash dumps, logs, API credentials, or `.env` files are included. These are private runtime data, not distributable application payload.

## Third-party components

This package contains third-party components that retain their own license and attribution terms. Review the applicable terms and include all required notices before redistributing the package. The presence of a component in an installation does not itself establish a redistribution license. The project owner is responsible for confirming the rights and obligations applicable to each component and installer.

## Integrity

Verify files against `checksums/SHA256SUMS.txt` before use. Checksums establish file integrity only; they do not certify safety, provenance, or licensing.

