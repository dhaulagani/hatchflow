# HatchFlow

An automated, zero-dependency in-place archive inbox processor that combines **[Bun](https://github.com/oven-sh/bun)** (Zig + JavaScriptCore orchestration, rule routing, `bun:sqlite` audit logging, and minimalist local web UI) with **[HatchZip](https://github.com/xevrion/hatchzip)** (Rust parallel in-place archive extractor).

## Why Combine Bun + HatchZip?

Traditional archive automation workflows waste up to **2x disk space** (holding both the archive and all extracted files simultaneously) and suffer from heavy Node/Electron runtime overhead.

- **HatchZip (Rust core):** Extracts `ZIP`, `7z`, `RAR`, `tar`, `.tar.gz`, `.tar.bz2`, `.tar.xz`, `.tar.zst`, and split archives **in place**—unpacking from the tail and progressively truncating/hole-punching the archive as files land, with preflight space verification (`hatchzip check --json`) and crash-safe resume.
- **Bun (TypeScript orchestrator):** Sub-20 ms CLI startup, stability-checked inbox folder watcher (never touches partial downloads), deterministic extension/regex rule routing, WAL-mode `bun:sqlite` audit history, and an optional minimalist local dashboard via `Bun.serve`.

## Architecture

```
Inbox Folder ──▶ Bun Stability Watcher ──▶ HatchZip Preflight (check --json)
                                                  │
                                                  ▼
  bun:sqlite Audit Log ◀── Bun Rule Router ◀── HatchZip In-Place Extract (Rust)
        │                        │
        ▼                        ▼
  Minimalist Web UI       Sorted Output Folders (CAD / GIS / Data / Docs / Media)
```

## Prerequisites

- [Bun](https://bun.sh) `>= 1.2`
- [HatchZip](https://github.com/xevrion/hatchzip/releases) binary (`hatchzip` / `hatchzip.exe`) placed in `./bin/` or available on `PATH`

On Windows, you can fetch the portable HatchZip binary automatically:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/setup-hatchzip.ps1
```

## Quick Start

```bash
# 1. Verify environment & binary paths
bun run src/cli.ts doctor

# 2. Process a single archive immediately
bun run src/cli.ts run path/to/archive.zip

# 3. Process all archives currently in the inbox folder
bun run src/cli.ts scan

# 4. Watch inbox continuously with the minimalist web dashboard
bun run src/cli.ts watch --ui --port 4780

# 5. View SQLite audit history & metrics
bun run src/cli.ts history

# 6. Install / remove Windows Explorer right-click context menu (per-user, no admin required)
bun run src/cli.ts context-menu install
bun run src/cli.ts context-menu status
bun run src/cli.ts context-menu uninstall
```

## Windows Explorer Right-Click Integration

Running `context-menu install` registers a native per-user (`HKCU`) cascading **HatchFlow** submenu (no administrator privileges required):

- **On any file (`*`)** (`.xlsx`, `.dwg`, `.pdf`, `.zip`, `.7z`, `.rar`, `.tar.*`, etc.):
  - *Pack to ZIP (HatchZip)*
  - *Extract & Sort In-Place (Save Space)*
  - *Extract & Sort (Keep Archive)*
  - *Extract Here In-Place (HatchZip)*
  - *Check Space Plan*
- **On folders**:
  - *Pack Folder to ZIP (HatchZip)*
  - *Scan Folder Archives with HatchFlow*

> On Windows 11, classic `HKCU` shell extensions appear under **Show more options** (`Shift + Right-click`).

### Standalone Binary Build

```bash
bun run build
# Produces bin/hatchflow.exe (keep bin/hatchzip.exe alongside it)
```

## Configuration (`hatchflow.json`)

| Key | Default | Description |
| :--- | :--- | :--- |
| `inboxDir` | `./workspace/inbox` | Folder monitored for incoming archives |
| `stagingDir` | `./workspace/staging` | Temporary per-run extraction directory |
| `outputBaseDir` | `./workspace/sorted` | Root directory for routed files |
| `dbPath` | `./workspace/hatchflow.sqlite` | SQLite WAL audit database path |
| `keepArchive` | `false` | `false` = in-place progressive removal; `true` = keep source archive |
| `keepFree` | `"2GB"` | Minimum free disk safety margin enforced by HatchZip |
| `nested` | `true` | Automatically unpack nested archives one level deep |
| `collisionPolicy` | `"rename"` | Behavior when destination file exists: `rename`, `skip`, or `overwrite` |
| `stabilityChecks` | `2` | Consecutive identical-size ticks before processing a file in `watch` mode |

> **Safety Note:** With `keepArchive: false` (default), HatchZip progressively deletes the source archive as files are extracted to save disk space. Pass `--keep-archive` on the CLI or set `"keepArchive": true` in `hatchflow.json` to preserve source archives.

## Testing

```bash
bun test
```

Runs unit tests (archive filtering, rule routing) and a live end-to-end test using `hatchzip pack`, `hatchzip check --json`, in-place `hatchzip extract`, file routing, and `bun:sqlite` audit verification.

## License

MIT — see [LICENSE](LICENSE). HatchZip itself is a separate upstream project by [xevrion/hatchzip](https://github.com/xevrion/hatchzip) licensed under MIT/Apache-2.0.
