import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_CONFIG, isSupportedArchive } from "../src/config";
import { buildContextMenuEntries, CONTEXT_MENU_ARCHIVE_EXTS } from "../src/context_menu";
import { AuditDB } from "../src/db";
import { packArchive, resolveHatchZipBin } from "../src/hatchzip";
import { processArchive } from "../src/pipeline";
import { matchRule } from "../src/router";
import type { HatchFlowConfig } from "../src/types";

const TMP_ROOT = join(import.meta.dir, ".tmp_test_workspace");

describe("HatchFlow Core & E2E Pipeline", () => {
  beforeAll(() => {
    rmSync(TMP_ROOT, { recursive: true, force: true });
    mkdirSync(TMP_ROOT, { recursive: true });
  });

  afterAll(() => {
    try {
      rmSync(TMP_ROOT, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {
      // Windows Defender / SQLite handle release race
    }
  });

  test("filters supported archives and ignores sidecars/temp files", () => {
    expect(isSupportedArchive("site_bundle.zip")).toBe(true);
    expect(isSupportedArchive("backup.7z")).toBe(true);
    expect(isSupportedArchive("dump.tar.zst")).toBe(true);
    expect(isSupportedArchive("dataset.part1.rar")).toBe(true);
    expect(isSupportedArchive("dataset.part2.rar")).toBe(false);
    expect(isSupportedArchive("download.zip.crdownload")).toBe(false);
    expect(isSupportedArchive("archive.zip.hatchzip")).toBe(false);
  });

  test("routes filenames to matching destination rules", () => {
    const r1 = matchRule("POP_Jakarta_3D.dwg", DEFAULT_CONFIG.rules, "Other");
    expect(r1.destination).toBe("CAD");

    const r2 = matchRule("Ring_JKT01.kmz", DEFAULT_CONFIG.rules, "Other");
    expect(r2.destination).toBe("GIS");

    const r3 = matchRule("SAP_PO_Dump.xlsx", DEFAULT_CONFIG.rules, "Other");
    expect(r3.destination).toBe("Data");

    const r4 = matchRule("notes.bin", DEFAULT_CONFIG.rules, "Other");
    expect(r4.destination).toBe("Other");
  });

  test("end-to-end: HatchZip in-place extract + rule routing + SQLite audit", async () => {
    const bin = resolveHatchZipBin();
    const srcFolder = join(TMP_ROOT, "sample_payload");
    mkdirSync(join(srcFolder, "nested"), { recursive: true });

    // Create sample files across different rule categories
    writeFileSync(join(srcFolder, "site_layout.dwg"), "DWG-MOCK-DATA-001");
    writeFileSync(join(srcFolder, "route_ring.kmz"), "KMZ-MOCK-DATA-002");
    writeFileSync(join(srcFolder, "nested", "po_tracker.xlsx"), "XLSX-MOCK-DATA-003");
    writeFileSync(join(srcFolder, "nested", "permit_summary.pdf"), "PDF-MOCK-DATA-004");

    const inboxDir = join(TMP_ROOT, "inbox");
    mkdirSync(inboxDir, { recursive: true });
    const zipPath = join(inboxDir, "project_drop.zip");

    const packed = await packArchive(bin, srcFolder, zipPath);
    expect(packed.success).toBe(true);
    expect(existsSync(zipPath)).toBe(true);

    const cfg: HatchFlowConfig = {
      ...DEFAULT_CONFIG,
      inboxDir,
      stagingDir: join(TMP_ROOT, "staging"),
      outputBaseDir: join(TMP_ROOT, "sorted"),
      dbPath: join(TMP_ROOT, "audit.sqlite"),
      keepArchive: false, // In-place mode: archive should be removed progressively
      keepFree: "10MB",
      nested: false,
      collisionPolicy: "rename",
    };

    const db = new AuditDB(cfg.dbPath);
    const res = await processArchive(zipPath, cfg, db);

    expect(res.status).toBe("success");
    expect(res.filesRouted).toBe(4);
    expect(res.filesSkipped).toBe(0);

    // In-place extraction removes original archive
    expect(existsSync(zipPath)).toBe(false);

    // Files routed cleanly into category folders
    expect(existsSync(join(cfg.outputBaseDir, "CAD", "site_layout.dwg"))).toBe(true);
    expect(existsSync(join(cfg.outputBaseDir, "GIS", "route_ring.kmz"))).toBe(true);
    expect(existsSync(join(cfg.outputBaseDir, "Data", "po_tracker.xlsx"))).toBe(true);
    expect(existsSync(join(cfg.outputBaseDir, "Docs", "permit_summary.pdf"))).toBe(true);

    // AuditDB recorded run + 4 routed files
    const summary = db.getSummary();
    expect(summary.total_runs).toBe(1);
    expect(summary.total_files_routed).toBe(4);
    expect(db.getRunFiles(res.runId).length).toBe(4);

    db.close();
  });

  test("builds cascading Windows Explorer context menu registry specs", () => {
    const entries = buildContextMenuEntries({
      projectRoot: join(import.meta.dir, ".."),
      hatchzipBin: resolveHatchZipBin(),
    });

    const allFilesRoot = entries.find(
      (e) => e.regPath === "HKCU\\Software\\Classes\\*\\shell\\HatchFlow"
    );
    expect(allFilesRoot).toBeDefined();
    expect(allFilesRoot?.values.some((v) => v.name === "SubCommands" && v.data === "")).toBe(true);

    const filePackCmd = entries.find(
      (e) => e.regPath === "HKCU\\Software\\Classes\\*\\shell\\HatchFlow\\shell\\01_pack_zip\\command"
    );
    expect(filePackCmd).toBeDefined();
    expect(filePackCmd?.values[0].data).toContain("pack \"%1\"");

    const dirPackCmd = entries.find(
      (e) => e.regPath === "HKCU\\Software\\Classes\\Directory\\shell\\HatchFlow\\shell\\01_pack_zip\\command"
    );
    expect(dirPackCmd).toBeDefined();
    expect(dirPackCmd?.values[0].data).toContain("pack \"%1\" --keep-source");

    // 1 universal (*) root + 5*2 subentries + 1 dir root + 2*2 dir subentries = 11 + 5 = 16
    expect(entries.length).toBe(16);
  });
});
