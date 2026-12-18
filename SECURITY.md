# Security Policy

## Reporting a vulnerability

Please do not open a public issue for security vulnerabilities.

Report privately via GitHub Security Advisories:
<https://github.com/0xzerolight/tabster/security/advisories/new>

Tabster is maintained by a single person on a best-effort basis. You can expect an acknowledgment within a reasonable time.

## Scope

Tabster has no accounts and no sign-in by design: anyone who can reach the server can read, edit and delete the library. Keep it on a trusted network, or put a reverse proxy with its own sign-in in front of it (README -> Opening it from other devices).

In scope:

- Code execution, path traversal or a crash in the handling of uploaded tab and audio files, which are untrusted until alphaTab has parsed them.
- Path traversal out of the folder `TABSTER_IMPORT_DIR` names (Library -> Add tabs -> Import a server folder).
- A share link (`/s/...`) that reaches anything other than its one tab and its audio.
- A way past the host-name and cross-site checks, such as a web page using DNS rebinding or a cross-site form that changes the library.
- The service worker keeping a deleted tab, audio file or share link reachable from its offline copies.
- The Docker image and its entrypoint, which starts as root to fix the data folder's owner and then drops to `PUID`/`PGID`.

Out of scope:

- Anything that follows from reaching the server without a sign-in: that is the design, not a flaw.
- Vulnerabilities in third-party services and libraries (YouTube, alphaTab), unless Tabster's use of them adds the problem.
- Issues requiring write access to the server's data folder.

## Supported versions

The latest release is supported. Older versions may receive critical patches at maintainer discretion.
