import { existsSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { resolveHatchZipBin } from "./hatchzip";

export const CONTEXT_MENU_ARCHIVE_EXTS = [
  ".zip",
  ".7z",
  ".rar",
  ".tar",
  ".gz",
  ".tgz",
  ".bz2",
  ".tbz2",
  ".xz",
  ".txz",
  ".zst",
  ".tzst",
  ".001",
];

export interface ContextMenuEntry {
  regPath: string;
  values: Array<{ name: string; type: "REG_SZ"; data: string }>;
}

export function resolveHatchFlowRunner(projectRoot?: string): {
  commandPrefix: string;
  iconPath: string;
  configPath: string;
} {
  const execName = basename(process.execPath).toLowerCase();
  const isBunRuntime = execName === "bun" || execName === "bun.exe";

  // In compiled Bun executables, import.meta.dir points to virtual B:\~BUN; use execPath / cwd instead.
  const inferredRoot = isBunRuntime
    ? resolve(import.meta.dir, "..")
    : resolve(dirname(process.execPath), "..");
  const root = resolve(projectRoot ?? (existsSync(join(process.cwd(), "hatchflow.json")) ? process.cwd() : inferredRoot));

  const compiledExe = isBunRuntime ? join(root, "bin", "hatchflow.exe") : process.execPath;
  const configPath = join(root, "hatchflow.json");
  const hatchzipGui = join(root, "bin", "hatchzip-gui.exe");
  const hatchzipCli = resolveHatchZipBin();

  const iconPath = existsSync(hatchzipGui)
    ? `${hatchzipGui},0`
    : existsSync(compiledExe)
      ? `${compiledExe},0`
      : `${hatchzipCli},0`;

  if (!isBunRuntime || existsSync(compiledExe)) {
    return {
      commandPrefix: `"${compiledExe}"`,
      iconPath,
      configPath,
    };
  }

  const cliTs = join(root, "src", "cli.ts");
  return {
    commandPrefix: `"${process.execPath}" run "${cliTs}"`,
    iconPath,
    configPath,
  };
}

function wrapCmd(inner: string, alwaysPause = false): string {
  if (alwaysPause) {
    return `cmd.exe /c "${inner} & echo. & pause"`;
  }
  return `cmd.exe /c "${inner} & if errorlevel 1 (echo. & pause) else (timeout /t 2 >nul)"`;
}

export function buildContextMenuEntries(opts?: {
  projectRoot?: string;
  hatchzipBin?: string;
}): ContextMenuEntry[] {
  const root = opts?.projectRoot ? resolve(opts.projectRoot) : undefined;
  const hatchzipBin = opts?.hatchzipBin ?? resolveHatchZipBin();
  const { commandPrefix, iconPath, configPath } = resolveHatchFlowRunner(root);

  const entries: ContextMenuEntry[] = [];

  const archiveSubActions = [
    {
      key: "01_extract_sort_inplace",
      label: "Extract && Sort In-Place (Save Space)",
      cmd: wrapCmd(`${commandPrefix} run "%1" --config "${configPath}"`),
    },
    {
      key: "02_extract_sort_keep",
      label: "Extract && Sort (Keep Archive)",
      cmd: wrapCmd(`${commandPrefix} run "%1" --keep-archive --config "${configPath}"`),
    },
    {
      key: "03_extract_here_inplace",
      label: "Extract Here In-Place (HatchZip)",
      cmd: wrapCmd(`"${hatchzipBin}" extract "%1" -y`),
    },
    {
      key: "04_check_space",
      label: "Check Space Plan",
      cmd: wrapCmd(`"${hatchzipBin}" check "%1"`, true),
    },
  ];

  // Cascading submenu on supported archive extensions (per-user HKCU, no admin required)
  for (const ext of CONTEXT_MENU_ARCHIVE_EXTS) {
    const base = `HKCU\\Software\\Classes\\SystemFileAssociations\\${ext}\\shell\\HatchFlow`;
    entries.push({
      regPath: base,
      values: [
        { name: "MUIVerb", type: "REG_SZ", data: "HatchFlow" },
        { name: "SubCommands", type: "REG_SZ", data: "" },
        { name: "Icon", type: "REG_SZ", data: iconPath },
      ],
    });
    for (const act of archiveSubActions) {
      entries.push({
        regPath: `${base}\\shell\\${act.key}`,
        values: [
          { name: "MUIVerb", type: "REG_SZ", data: act.label },
          { name: "Icon", type: "REG_SZ", data: iconPath },
        ],
      });
      entries.push({
        regPath: `${base}\\shell\\${act.key}\\command`,
        values: [{ name: "", type: "REG_SZ", data: act.cmd }],
      });
    }
  }

  // Cascading submenu on folders: Pack to ZIP + Scan folder
  const dirBase = "HKCU\\Software\\Classes\\Directory\\shell\\HatchFlow";
  entries.push({
    regPath: dirBase,
    values: [
      { name: "MUIVerb", type: "REG_SZ", data: "HatchFlow" },
      { name: "SubCommands", type: "REG_SZ", data: "" },
      { name: "Icon", type: "REG_SZ", data: iconPath },
    ],
  });

  const dirSubActions = [
    {
      key: "01_pack_zip",
      label: "Pack Folder to ZIP (HatchZip)",
      cmd: wrapCmd(`"${hatchzipBin}" pack "%1" --keep-source`),
    },
    {
      key: "02_scan_folder",
      label: "Scan Folder Archives with HatchFlow",
      cmd: wrapCmd(`${commandPrefix} scan --inbox "%1" --config "${configPath}"`, true),
    },
  ];

  for (const act of dirSubActions) {
    entries.push({
      regPath: `${dirBase}\\shell\\${act.key}`,
      values: [
        { name: "MUIVerb", type: "REG_SZ", data: act.label },
        { name: "Icon", type: "REG_SZ", data: iconPath },
      ],
    });
    entries.push({
      regPath: `${dirBase}\\shell\\${act.key}\\command`,
      values: [{ name: "", type: "REG_SZ", data: act.cmd }],
    });
  }

  return entries;
}

async function runReg(args: string[]): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn(["reg.exe", ...args], { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { exitCode, stdout: stdout.trim(), stderr: stderr.trim() };
}

export async function installContextMenu(opts?: {
  projectRoot?: string;
  hatchzipBin?: string;
}): Promise<{ installedKeys: number; extensions: string[] }> {
  if (process.platform !== "win32") {
    throw new Error("Explorer context menu integration is only supported on Windows.");
  }

  const entries = buildContextMenuEntries(opts);
  for (const entry of entries) {
    for (const val of entry.values) {
      const args =
        val.name === ""
          ? ["add", entry.regPath, "/ve", "/t", val.type, "/d", val.data, "/f"]
          : ["add", entry.regPath, "/v", val.name, "/t", val.type, "/d", val.data, "/f"];
      const res = await runReg(args);
      if (res.exitCode !== 0) {
        throw new Error(`Failed to write registry key ${entry.regPath}: ${res.stderr}`);
      }
    }
  }

  return { installedKeys: entries.length, extensions: CONTEXT_MENU_ARCHIVE_EXTS };
}

export async function uninstallContextMenu(): Promise<{ removedRoots: number }> {
  if (process.platform !== "win32") {
    throw new Error("Explorer context menu integration is only supported on Windows.");
  }

  const roots = [
    ...CONTEXT_MENU_ARCHIVE_EXTS.map(
      (ext) => `HKCU\\Software\\Classes\\SystemFileAssociations\\${ext}\\shell\\HatchFlow`
    ),
    "HKCU\\Software\\Classes\\Directory\\shell\\HatchFlow",
  ];

  let removed = 0;
  for (const regPath of roots) {
    const res = await runReg(["delete", regPath, "/f"]);
    if (res.exitCode === 0) removed += 1;
  }

  return { removedRoots: removed };
}

export async function getContextMenuStatus(): Promise<{
  installed: boolean;
  registeredExtensions: string[];
  directoryMenuInstalled: boolean;
}> {
  if (process.platform !== "win32") {
    return { installed: false, registeredExtensions: [], directoryMenuInstalled: false };
  }

  const registeredExtensions: string[] = [];
  for (const ext of CONTEXT_MENU_ARCHIVE_EXTS) {
    const regPath = `HKCU\\Software\\Classes\\SystemFileAssociations\\${ext}\\shell\\HatchFlow`;
    const res = await runReg(["query", regPath]);
    if (res.exitCode === 0) registeredExtensions.push(ext);
  }

  const dirRes = await runReg(["query", "HKCU\\Software\\Classes\\Directory\\shell\\HatchFlow"]);
  const directoryMenuInstalled = dirRes.exitCode === 0;

  return {
    installed: registeredExtensions.length > 0 && directoryMenuInstalled,
    registeredExtensions,
    directoryMenuInstalled,
  };
}
