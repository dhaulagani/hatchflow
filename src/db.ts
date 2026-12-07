import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { PipelineRunResult, RoutedFile } from "./types";

export interface RunRow {
  id: number;
  started_at: string;
  archive_name: string;
  archive_size_bytes: number;
  status: string;
  duration_ms: number;
  files_routed: number;
  files_skipped: number;
  message: string;
}

export class AuditDB {
  private db: Database;

  constructor(dbPath: string) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath, { create: true });
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA synchronous = NORMAL;");
    this.initSchema();
  }

  private initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        started_at TEXT NOT NULL,
        archive_name TEXT NOT NULL,
        archive_path TEXT NOT NULL,
        archive_size_bytes INTEGER NOT NULL,
        status TEXT NOT NULL,
        duration_ms INTEGER NOT NULL,
        files_routed INTEGER NOT NULL DEFAULT 0,
        files_skipped INTEGER NOT NULL DEFAULT 0,
        message TEXT NOT NULL DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS routed_files (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        run_id INTEGER NOT NULL,
        source_path TEXT NOT NULL,
        dest_path TEXT NOT NULL,
        rule_name TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        status TEXT NOT NULL,
        FOREIGN KEY (run_id) REFERENCES runs(id) ON DELETE CASCADE
      );
    `);
  }

  recordRun(result: Omit<PipelineRunResult, "runId">): number {
    const insertRun = this.db.prepare(`
      INSERT INTO runs (
        started_at, archive_name, archive_path, archive_size_bytes,
        status, duration_ms, files_routed, files_skipped, message
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertFile = this.db.prepare(`
      INSERT INTO routed_files (run_id, source_path, dest_path, rule_name, size_bytes, status)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    const tx = this.db.transaction(() => {
      const info = insertRun.run(
        new Date().toISOString(),
        result.archiveName,
        result.archivePath,
        result.archiveSizeBytes,
        result.status,
        result.durationMs,
        result.filesRouted,
        result.filesSkipped,
        result.message
      );
      const runId = Number(info.lastInsertRowid);
      for (const f of result.routedFiles) {
        insertFile.run(runId, f.sourcePath, f.destPath, f.ruleName, f.sizeBytes, f.status);
      }
      return runId;
    });

    return tx();
  }

  getRecentRuns(limit = 20): RunRow[] {
    return this.db
      .prepare(
        `SELECT id, started_at, archive_name, archive_size_bytes, status, duration_ms, files_routed, files_skipped, message
         FROM runs ORDER BY id DESC LIMIT ?`
      )
      .all(limit) as RunRow[];
  }

  getRunFiles(runId: number): RoutedFile[] {
    const rows = this.db
      .prepare(
        `SELECT source_path, dest_path, rule_name, size_bytes, status
         FROM routed_files WHERE run_id = ? ORDER BY id ASC`
      )
      .all(runId) as Array<{
      source_path: string;
      dest_path: string;
      rule_name: string;
      size_bytes: number;
      status: RoutedFile["status"];
    }>;

    return rows.map((r) => ({
      sourcePath: r.source_path,
      destPath: r.dest_path,
      ruleName: r.rule_name,
      sizeBytes: r.size_bytes,
      status: r.status,
    }));
  }

  getSummary() {
    return this.db
      .prepare(
        `SELECT
           COUNT(*) AS total_runs,
           SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) AS successful_runs,
           COALESCE(SUM(files_routed), 0) AS total_files_routed,
           COALESCE(SUM(archive_size_bytes), 0) AS total_archive_bytes,
           COALESCE(AVG(duration_ms), 0) AS avg_duration_ms
         FROM runs`
      )
      .get() as {
      total_runs: number;
      successful_runs: number;
      total_files_routed: number;
      total_archive_bytes: number;
      avg_duration_ms: number;
    };
  }

  close() {
    try {
      this.db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    } catch {
      // Ignore if already closed
    }
    this.db.close();
  }
}
