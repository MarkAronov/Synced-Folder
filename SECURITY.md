# Security

## Reporting a problem

Please report vulnerabilities privately through GitHub: on the repository, open **Security**, then **Report a vulnerability** (https://github.com/MarkAronov/synced-folder/security/advisories/new). Please do not open a public issue for something that could be abused.

## Who this is built for

Synced Folder is for computers you control, on a network you trust, such as a home or office LAN. It is not designed to be exposed to the internet and has not been audited.

## What is protected

| Risk                                                | What the app does                                                                                                                                                                                                                                                                                                                                                                    |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A stranger on the network connects as a partner     | Pairing needs a 6-digit code shown on the other computer. Codes work once, expire after 5 minutes, are limited to 5 wrong tries per minute per address, and are replaced after 10 wrong tries overall. After pairing, a random 256-bit secret is used, compared in constant time.                                                                                                    |
| A partner writes or deletes outside a shared folder | Paths from partners are split into segments and validated (no `..`, no drive letters or stream colons, no reserved device names, no trailing dots or spaces), re-checked against the real folder, and refused if a symlink inside the share leaves it.                                                                                                                               |
| A partner sends malformed or hostile messages       | Every message is parsed with zod. Bad input becomes a log entry; it never throws into the process. A partner can only act on shares it owns and may leave at most 20 offers pending.                                                                                                                                                                                                 |
| A partner overloads the app                         | Files over 50 MB are refused and the packet size is capped to match.                                                                                                                                                                                                                                                                                                                 |
| The window is compromised                           | The renderer is sandboxed with context isolation and no Node access. It can call eight fixed methods (seven actions and one state subscription), the actions validated again in the main process, from our own page only. Navigation away and non-https links are blocked, browser permissions are denied except clipboard write, and the page has a strict content security policy. |
| Secrets in the repo                                 | A gitleaks scan runs on every commit and in CI.                                                                                                                                                                                                                                                                                                                                      |

## What is not protected

- **No encryption in transit.** Messages and file contents travel over plain WebSocket. Someone who can observe traffic between the two computers can read it, and could alter it after pairing. Use a trusted network, or tunnel the traffic (for example over a VPN).
- **A paired partner is trusted with the folders you share.** They can add, change and delete files in those folders, which then sync to your copy.
- **No persistent state.** Pairings and shares live in memory only, so a restart means pairing again. This is a limit, and also means no secret is ever written to disk.
- Windows is the only platform I have tested.

## Supported versions

Only the latest commit on `main` is supported.
