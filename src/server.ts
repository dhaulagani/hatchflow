import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { isSupportedArchive } from "./config";
import { AuditDB } from "./db";
import { processArchive } from "./pipeline";
import type { HatchFlowConfig } from "./types";

const DASHBOARD_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>HatchFlow — Archive Pipeline</title>
<style>
  :root { --ink:#111827; --body:#374151; --muted:#6b7280; --line:#e5e7eb; --soft:#f9fafb; --crit:#991b1b; }
  * { box-sizing:border-box; margin:0; padding:0; }
  body { font-family:"Segoe UI",system-ui,sans-serif; color:var(--ink); background:#fff; max-width:1040px; margin:0 auto; padding:28px 20px; line-height:1.45; }
  header { display:flex; justify-content:space-between; align-items:flex-end; border-bottom:2px solid var(--ink); padding-bottom:12px; margin-bottom:20px; }
  h1 { font-size:20px; font-weight:700; letter-spacing:-0.01em; }
  .sub { font-size:12px; color:var(--muted); margin-top:2px; }
  button { font:600 12px/1 inherit; background:var(--ink); color:#fff; border:none; padding:9px 14px; border-radius:4px; cursor:pointer; }
  button:hover { opacity:.88; }
  .kpis { display:grid; grid-template-columns:repeat(4,1fr); gap:12px; margin-bottom:24px; }
  .kpi { background:var(--soft); border-top:1px solid #9ca3af; border-bottom:1px solid #9ca3af; padding:12px 14px; }
  .kpi .lbl { font-size:10px; font-weight:700; color:var(--muted); text-transform:uppercase; letter-spacing:.04em; }
  .kpi .val { font-size:22px; font-weight:700; margin-top:4px; }
  h2 { font-size:12px; font-weight:700; text-transform:uppercase; letter-spacing:.05em; border-bottom:1px solid var(--ink); padding-bottom:6px; margin:20px 0 10px; }
  table { width:100%; border-collapse:collapse; font-size:13px; }
  th { text-align:left; font-size:11px; font-weight:700; color:var(--muted); text-transform:uppercase; background:#f3f4f6; border-bottom:1px solid var(--ink); padding:8px 10px; }
  td { padding:9px 10px; border-bottom:1px solid var(--line); color:var(--body); vertical-align:top; }
  .ok { font-weight:600; color:var(--ink); }
  .err { font-weight:600; color:var(--crit); }
  .mono { font-family:Consolas,monospace; font-size:12px; }
</style>
</head>
<body>
  <header>
    <div>
      <h1>HatchFlow</h1>
      <div class="sub">Bun Orchestrator + HatchZip Rust In-Place Extractor</div>
    </div>
    <button id="scanBtn">Scan Inbox Now</button>
  </header>
  <section class="kpis" id="kpis"></section>
  <h2>Recent Pipeline Runs</h2>
  <table>
    <thead><tr><th>ID</th><th>Time</th><th>Archive</th><th>Status</th><th>Routed</th><th>Duration</th><th>Note</th></tr></thead>
    <tbody id="runs"></tbody>
  </table>
<script>
function fmtBytes(b){ if(!b) return '0 B'; const u=['B','KB','MB','GB']; let i=0,n=b; while(n>=1024&&i<u.length-1){n/=1024;i++;} return n.toFixed(1)+' '+u[i]; }
async function refresh(){
  const [st, runs] = await Promise.all([fetch('/api/status').then(r=>r.json()), fetch('/api/runs').then(r=>r.json())]);
  document.getElementById('kpis').innerHTML = [
    ['Total Runs', st.summary.total_runs],
    ['Files Routed', st.summary.total_files_routed],
    ['Data Processed', fmtBytes(st.summary.total_archive_bytes)],
    ['Avg Duration', Math.round(st.summary.avg_duration_ms) + ' ms']
  ].map(([l,v]) => '<div class="kpi"><div class="lbl">'+l+'</div><div class="val">'+v+'</div></div>').join('');
  document.getElementById('runs').innerHTML = runs.length ? runs.map(r =>
    '<tr><td class="mono">#'+r.id+'</td><td class="mono">'+r.started_at.slice(0,19).replace('T',' ')+'</td><td><strong>'+r.archive_name+'</strong><br><span class="sub">'+fmtBytes(r.archive_size_bytes)+'</span></td><td class="'+(r.status==='success'?'ok':'err')+'">'+r.status+'</td><td>'+r.files_routed+'</td><td class="mono">'+r.duration_ms+' ms</td><td>'+r.message+'</td></tr>'
  ).join('') : '<tr><td colspan="7" style="text-align:center;color:#6b7280">No runs recorded yet.</td></tr>';
}
document.getElementById('scanBtn').onclick = async () => {
  await fetch('/api/scan', { method: 'POST' });
  await refresh();
};
refresh();
setInterval(refresh, 4000);
</script>
</body>
</html>`;

export function startDashboardServer(config: HatchFlowConfig, db: AuditDB, port = 4780) {
  return Bun.serve({
    port,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/") {
        return new Response(DASHBOARD_HTML, {
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      }
      if (url.pathname === "/api/status") {
        return Response.json({
          inboxDir: config.inboxDir,
          outputBaseDir: config.outputBaseDir,
          keepArchive: config.keepArchive,
          keepFree: config.keepFree,
          summary: db.getSummary(),
        });
      }
      if (url.pathname === "/api/runs") {
        return Response.json(db.getRecentRuns(30));
      }
      if (url.pathname === "/api/scan" && req.method === "POST") {
        const processed = [];
        if (existsSync(config.inboxDir)) {
          for (const entry of readdirSync(config.inboxDir, { withFileTypes: true })) {
            if (entry.isFile() && isSupportedArchive(entry.name)) {
              const res = await processArchive(join(config.inboxDir, entry.name), config, db);
              processed.push(res);
            }
          }
        }
        return Response.json({ processedCount: processed.length, processed });
      }
      return new Response("Not Found", { status: 404 });
    },
  });
}
