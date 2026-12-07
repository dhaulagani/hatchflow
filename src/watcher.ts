import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { isSupportedArchive } from "./config";
import { AuditDB } from "./db";
import { processArchive } from "./pipeline";
import type { HatchFlowConfig, PipelineRunResult } from "./types";

interface TrackedCandidate {
  lastSize: number;
  stableTicks: number;
}

export function startInboxWatcher(
  config: HatchFlowConfig,
  db: AuditDB,
  onProcessed?: (res: PipelineRunResult) => void
) {
  mkdirSync(config.inboxDir, { recursive: true });
  const tracked = new Map<string, TrackedCandidate>();
  const inFlight = new Set<string>();
  const completedKeepArchive = new Set<string>();
  let running = true;

  async function scanOnce() {
    if (!running || !existsSync(config.inboxDir)) return;

    const entries = readdirSync(config.inboxDir, { withFileTypes: true });
    const seenNow = new Set<string>();

    for (const entry of entries) {
      if (!entry.isFile() || !isSupportedArchive(entry.name)) continue;
      const fullPath = join(config.inboxDir, entry.name);
      seenNow.add(fullPath);

      if (inFlight.has(fullPath) || completedKeepArchive.has(fullPath)) continue;

      let size: number;
      try {
        size = statSync(fullPath).size;
      } catch {
        continue;
      }
      if (size === 0) continue;

      const prev = tracked.get(fullPath);
      if (prev && prev.lastSize === size) {
        prev.stableTicks += 1;
      } else {
        tracked.set(fullPath, { lastSize: size, stableTicks: 1 });
        continue;
      }

      if (prev.stableTicks >= config.stabilityChecks) {
        tracked.delete(fullPath);
        inFlight.add(fullPath);
        try {
          const result = await processArchive(fullPath, config, db);
          if (config.keepArchive && result.status === "success") {
            completedKeepArchive.add(fullPath);
          }
          onProcessed?.(result);
        } finally {
          inFlight.delete(fullPath);
        }
      }
    }

    // Prune entries that disappeared from inbox
    for (const key of tracked.keys()) {
      if (!seenNow.has(key)) tracked.delete(key);
    }
  }

  const timer = setInterval(() => {
    void scanOnce();
  }, config.watchIntervalMs);

  void scanOnce();

  return {
    stop() {
      running = false;
      clearInterval(timer);
    },
  };
}
