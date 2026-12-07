import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { isSupportedArchive, loadConfig } from "./config";
import { AuditDB } from "./db";
import { resolveHatchZipBin } from "./hatchzip";
import { processArchive } from "./pipeline";
import { startDashboardServer } from "./server";
import { startInboxWatcher } from "./watcher";

function printHelp() {
  console.log(`
HatchFlow — Automated In-Place Archive Inbox Processor (Bun + HatchZip)

Usage:
  hatchflow run <archive> [--config <path>] [--keep-archive]
  hatchflow scan [--config <path>]
  hatchflow watch [--config <path>] [--ui] [--port 4780]
  hatchflow history [limit] [--config <path>]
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
    mkdirSync(config.inboxDir, { recursive: true });
    const entries = readdirSync(config.inboxDir, { withFileTypes: true }).filter(
      (e) => e.isFile() && isSupportedArchive(e.name)
    );
    if (entries.length === 0) {
      console.log(`No supported archives found in ${config.inboxDir}`);
      db.close();
      return;
    }
    for (const entry of entries) {
      const res = await processArchive(join(config.inboxDir, entry.name), config, db);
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
