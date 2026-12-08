import { existsSync, mkdirSync, readdirSync, rmSync, statSync, copyFileSync } from "node:fs";
import { basename, dirname, join, parse, resolve } from "node:path";
import { isSupportedArchive, loadConfig } from "./config";
import {
  getContextMenuStatus,
  installContextMenu,
  uninstallContextMenu,
} from "./context_menu";
import { AuditDB } from "./db";
import { packArchive, resolveHatchZipBin } from "./hatchzip";
import { processArchive } from "./pipeline";
import { startDashboardServer } from "./server";
import { startInboxWatcher } from "./watcher";

function printHelp() {
  console.log(`
HatchFlow — Automated In-Place Archive Inbox Processor (Bun + HatchZip)

Usage:
  hatchflow run <archive> [--config <path>] [--keep-archive]
  hatchflow pack <file-or-folder> [-o <dest.zip>] [--config <path>]
  hatchflow scan [--inbox <dir>] [--config <path>]
  hatchflow watch [--config <path>] [--ui] [--port 4780]
  hatchflow history [limit] [--config <path>]
  hatchflow context-menu <install|uninstall|status>
  hatchflow doctor [--config <path>]
`);
}

function getFlagValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : undefined;
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0];

  if (!cmd || cmd === "-h" || cmd === "--help") {
    printHelp();
    return;
  }

  const configPath = getFlagValue(args, "--config");
  const config = await loadConfig(configPath);
  if (args.includes("--keep-archive")) config.keepArchive = true;

  if (cmd === "doctor") {
    const bin = resolveHatchZipBin(config.hatchzipBin);
    console.log(`Bun:       ${Bun.version}`);
    console.log(`HatchZip:  ${bin}`);
    console.log(`Inbox:     ${config.inboxDir}`);
    console.log(`Output:    ${config.outputBaseDir}`);
    console.log(`Database:  ${config.dbPath}`);
    console.log(`Rules:     ${config.rules.length} configured`);
    return;
  }

  if (cmd === "pack") {
    const targetArg = args[1];
    if (!targetArg) {
      console.error("Error: missing <file-or-folder> path.");
      process.exit(2);
    }
    const targetPath = resolve(targetArg);
    if (!existsSync(targetPath)) {
      console.error(`Error: path not found: ${targetPath}`);
      process.exit(1);
    }
    const bin = resolveHatchZipBin(config.hatchzipBin);
    const outFlag = getFlagValue(args, "-o") ?? getFlagValue(args, "--output");
    const stat = statSync(targetPath);

    if (stat.isDirectory()) {
      const destZip = outFlag ? resolve(outFlag) : `${targetPath}.zip`;
      const res = await packArchive(bin, targetPath, destZip);
      if (!res.success) {
        console.error(`Pack failed: ${res.stderr}`);
        process.exit(1);
      }
      console.log(`Packed folder -> ${destZip}`);
      return;
    }

    // Single file: stage into a temporary folder so HatchZip packs it cleanly
    const parsed = parse(targetPath);
    const destZip = outFlag ? resolve(outFlag) : join(parsed.dir, `${parsed.name}.zip`);
    const tmpStage = join(dirname(destZip), `.hatchflow_pack_${Date.now()}`);
    mkdirSync(tmpStage, { recursive: true });
    try {
      copyFileSync(targetPath, join(tmpStage, basename(targetPath)));
      const res = await packArchive(bin, tmpStage, destZip);
      if (!res.success) {
        console.error(`Pack failed: ${res.stderr}`);
        process.exit(1);
      }
      console.log(`Packed file -> ${destZip}`);
    } finally {
      rmSync(tmpStage, { recursive: true, force: true });
    }
    return;
  }

  if (cmd === "context-menu") {
    const action = args[1];
    if (action === "install") {
      const res = await installContextMenu({ hatchzipBin: config.hatchzipBin });
      console.log(
        `Installed Windows Explorer context menu (${res.installedKeys} keys across ${res.extensions.length} archive types + folder menu).`
      );
      console.log("Note: On Windows 11, look under 'Show more options' (Shift + Right-click).");
      return;
    }
    if (action === "uninstall") {
      const res = await uninstallContextMenu();
      console.log(`Removed Windows Explorer context menu (${res.removedRoots} menu roots deleted).`);
      return;
    }
    if (action === "status") {
      const st = await getContextMenuStatus();
      console.log(`Installed: ${st.installed}`);
      console.log(`Folder menu: ${st.directoryMenuInstalled}`);
      console.log(`Archive extensions (${st.registeredExtensions.length}): ${st.registeredExtensions.join(", ")}`);
      return;
    }
    console.error("Usage: hatchflow context-menu <install|uninstall|status>");
    process.exit(2);
  }

  const db = new AuditDB(config.dbPath);

  if (cmd === "run") {
    const archiveArg = args[1];
    if (!archiveArg) {
      console.error("Error: missing <archive> path.");
      process.exit(2);
    }
    const archivePath = resolve(archiveArg);
    const res = await processArchive(archivePath, config, db, process.env.HATCHZIP_PASSWORD);
    console.log(
      `[#${res.runId}] ${res.archiveName} -> ${res.status} (${res.durationMs}ms) | routed=${res.filesRouted}, skipped=${res.filesSkipped} | ${res.message}`
    );
    db.close();
    process.exit(res.status === "success" ? 0 : 1);
  }

  if (cmd === "scan") {
    const inboxOverride = getFlagValue(args, "--inbox");
    const targetInbox = inboxOverride ? resolve(inboxOverride) : config.inboxDir;
    mkdirSync(targetInbox, { recursive: true });
    const entries = readdirSync(targetInbox, { withFileTypes: true }).filter(
      (e) => e.isFile() && isSupportedArchive(e.name)
    );
    if (entries.length === 0) {
      console.log(`No supported archives found in ${targetInbox}`);
      db.close();
      return;
    }
    for (const entry of entries) {
      const res = await processArchive(join(targetInbox, entry.name), config, db);
      console.log(
        `[#${res.runId}] ${res.archiveName} -> ${res.status} (${res.durationMs}ms) | routed=${res.filesRouted}`
      );
    }
    db.close();
    return;
  }

  if (cmd === "history") {
    const limit = Number(args[1] ?? 15) || 15;
    const summary = db.getSummary();
    console.log(
      `Total Runs: ${summary.total_runs} | Success: ${summary.successful_runs} | Files Routed: ${summary.total_files_routed} | Avg: ${Math.round(summary.avg_duration_ms)}ms\n`
    );
    for (const row of db.getRecentRuns(limit)) {
      console.log(
        `#${row.id} | ${row.started_at} | ${row.archive_name} | ${row.status} | routed=${row.files_routed} | ${row.duration_ms}ms | ${row.message}`
      );
    }
    db.close();
    return;
  }

  if (cmd === "watch") {
    console.log(`Watching inbox: ${config.inboxDir}`);
    console.log(`Routing output: ${config.outputBaseDir} (keepArchive=${config.keepArchive})`);
    const watcher = startInboxWatcher(config, db, (res) => {
      console.log(
        `[#${res.runId}] ${res.archiveName} -> ${res.status} (${res.durationMs}ms) | routed=${res.filesRouted} | ${res.message}`
      );
    });

    let server: ReturnType<typeof startDashboardServer> | undefined;
    if (args.includes("--ui")) {
      const port = Number(getFlagValue(args, "--port") ?? 4780);
      server = startDashboardServer(config, db, port);
      console.log(`Dashboard live: http://127.0.0.1:${server.port}`);
    }

    process.on("SIGINT", () => {
      watcher.stop();
      server?.stop();
      db.close();
      process.exit(0);
    });
    return;
  }

  console.error(`Unknown command: ${cmd}`);
  printHelp();
  db.close();
  process.exit(2);
}

main().catch((err) => {
  console.error("Fatal:", err instanceof Error ? err.message : err);
  process.exit(1);
});
