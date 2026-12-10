# Synced Folder

Keep folders in sync between computers on the same network. No cloud, no account, no database: you pair two computers once, pick a folder, and changes on either side show up on the other.

![Synced Folder, dark theme](docs/screenshots/app-dark.png)

<details>
<summary>Light theme</summary>

![Synced Folder, light theme](docs/screenshots/app-light.png)

</details>

## What it does

- **Pair two computers** with their address and a 6-digit code shown on the other screen.
- **Share a folder** with a partner. They choose where it lands on their computer and sync starts.
- **Syncs both ways**: new files, edits, deletes, new folders and removed folders, live.
- **Stays on your network.** Files go straight from one computer to the other.
- Light and dark theme that follow the system, keyboard friendly, and checked against WCAG 2.2 AA with axe-core.

It was tested on Windows 11. The build is configured for macOS and Linux too, but I have not run it there.

## Run it

You need [Bun](https://bun.sh) and a current Node LTS for the build tools (Electron brings its own runtime).

```sh
bun install
bun run dev          # run with hot reload
bun run build        # build to out/
bun run package      # build a Windows installer into release/
bun run package:dir  # same, unpacked, no installer (faster)
```

The app listens on port **9000**. If that is taken, start it with `SYNCED_FOLDER_PORT=9100`. The first time it runs, Windows may ask whether to allow it through the firewall: allow it on private networks, otherwise other computers cannot reach it.

## Using it

1. Open the app on both computers. Each shows its own address and a pairing code.
2. On computer A, type computer B's address (for example `192.168.1.30:9000`) and the code shown on B, then press **Connect**. Both now list each other as online.
3. On A, press **Share a folder** next to B and pick a folder.
4. On B, an offer appears at the top. Press **Choose where to save** and pick where the folder should go.
5. Both copies are now kept in sync. **Stop sharing** or **Remove** partner at any time; the files stay where they are.

A pairing code works once and changes every 5 minutes. You only pair once: after that the two computers reconnect on their own.

## How it works

```mermaid
flowchart LR
    subgraph A["Computer A"]
        UIA["React UI"] -- "typed IPC (8 methods)" --> MA["Electron main<br/>sync engine"]
        MA --- FA[("shared folder")]
    end
    subgraph B["Computer B"]
        MB["Electron main<br/>sync engine"] --- FB[("shared folder")]
        UIB["React UI"] -- "typed IPC" --> MB
    end
    MA <-- "socket.io (one connection per pair)" --> MB
```

The window never touches the network. It calls a fixed set of methods exposed by the preload script (`window.api`), and the sync engine in the Electron main process does the rest.

**Pairing.** Computer A connects with B's code. B checks it (single use, expires after 5 minutes, five wrong tries per minute per address, and the code is replaced after ten wrong tries overall). B answers with a random secret, and from then on A presents that secret instead of a code, including after a dropped connection.

**Syncing.** Each shared folder has an id. A watcher ([chokidar](https://github.com/paulmillr/chokidar)) sends changes as messages, and the other side applies them:

| Message                                                        | Meaning                                                     |
| -------------------------------------------------------------- | ----------------------------------------------------------- |
| `share-offer`, `share-accept`, `share-decline`, `share-remove` | Negotiating a shared folder                                 |
| `fs-add`, `fs-change`                                          | A file was created or edited (whole file)                   |
| `fs-unlink`, `fs-mkdir`, `fs-rmdir`                            | A file was deleted, a folder created or removed             |
| `bye`                                                          | Partner removed (acknowledged before the connection closes) |

Every message is parsed with [zod](https://zod.dev) before anything looks at it, paths are checked so a partner can never reach outside a shared folder (including through symlinks), files are written to a temporary name and renamed into place, and changes the app made itself are not sent back.

The original project document (in Hebrew) is in [`docs/project-document.docx`](docs/project-document.docx).

## Security

Short version: it is built for computers you trust on a network you trust.

- Partners must know a one-time code; nothing else can connect.
- Partners can only touch folders you shared with them, and only inside those folders.
- The window is sandboxed, has no Node access, cannot navigate away, and can call only the typed API.
- **Traffic is not encrypted.** Files and messages travel over plain WebSocket on your network, so anyone who can watch that network can read them. Do not use it on public Wi-Fi.

Details, limits and how to report a problem are in [SECURITY.md](SECURITY.md).

## Limits

- **Last write wins.** If both sides edit the same file at once, one edit is lost.
- **Whole files, up to 50 MB.** Bigger files are skipped, and the activity log says so.
- **Nothing is saved between runs.** After a restart you pair again. Shared folders have to be shared again too (the files stay).
- **Edits made while a partner was offline do not catch up.** New files do.
- No conflict copies, no version history, no relay: both computers must be reachable from each other.

## Development

```sh
bun run test        # engine integration tests (real sockets) and UI tests
bun run check       # Biome lint and format
bun run typecheck   # tsc for the main and renderer projects
```

```
src/
  main/            Electron main process
    engine/        the sync engine; no Electron imports, tested on its own
  preload/         the typed bridge (window.api)
  renderer/        React 19 + Tailwind v4 UI
  shared/          types shared by main and renderer
docs/              project document, screenshots
```

Stack: Electron 45, electron-vite, React 19, Tailwind v4 with shadcn/ui-style components and Lucide icons, socket.io, chokidar, zod, TypeScript, Bun, Vitest, Biome. The conventions follow my other projects, [Pars](https://github.com/MarkAronov/Pars) and [SkillVector](https://github.com/MarkAronov/SkillVector).

## License

[MIT](LICENSE)
