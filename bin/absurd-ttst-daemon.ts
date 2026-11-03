#!/usr/bin/env bun
/**
 * absurd-ttst daemon — dark HTML surface :25292 (omp-wtf aesthetic).
 *
 * Re-scans the session corpus LIVE on each request (TTL-cached 60s — the scan
 * takes ~2.5s for 675 files). Binds 0.0.0.0 so the Pixel can open it over LAN.
 */
import { fullScan, sessionFiles, scanSessionFile, type TtstTurn } from "../src/engine.ts";
import { runAllExperiments } from "../src/experiments.ts";
import { runForensics } from "../src/forensics.ts";

const port = Number(Bun.argv[Bun.argv.indexOf("--port") + 1] ?? 25292);

const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const AUDIT_TTL_MS = 60_000;
let cache: { at: number; turns: TtstTurn[]; files: number } | null = null;
function corpus(force = false): { turns: TtstTurn[]; files: number } {
	if (!force && cache && Date.now() - cache.at < AUDIT_TTL_MS) return cache;
	const files = sessionFiles();
	const turns: TtstTurn[] = [];
	for (const f of files) turns.push(...scanSessionFile(f));
	cache = { at: Date.now(), turns, files: files.length };
	return cache;
}

function render(): string {
	const { turns, files } = corpus();
	const real = turns.filter(t => t.stranded && t.blockCount >= 2);
	const measurable = turns.filter(t => t.ttok1Ms !== undefined);
	const expText = runAllExperiments(turns);
	const forensics = runForensics(turns);

	const byModel = new Map<string, { turns: number; strands: number; worst: number; gaps: number[] }>();
	for (const t of measurable) {
		const k = `${t.provider ?? "?"}/${t.model ?? "?"}`;
		const b = byModel.get(k) ?? { turns: 0, strands: 0, worst: 0, gaps: [] };
		b.turns++;
		if (t.stranded && t.blockCount >= 2) b.strands++;
		b.worst = Math.max(b.worst, t.ttok1Ms ?? 0);
		b.gaps.push(t.ttok1Ms!);
		byModel.set(k, b);
	}
	const rows = [...byModel.entries()]
		.filter(([, b]) => b.turns >= 30)
		.sort((a, c) => c[1].strands / c[1].turns - a[1].strands / a[1].turns)
		.slice(0, 18)
		.map(([k, b]) => {
			const rate = ((b.strands / b.turns) * 100).toFixed(2);
			const pct = Math.min(100, (b.strands / b.turns) * 100 * 50);
			const worst = b.worst >= 10000 ? `${(b.worst / 1000).toFixed(1)}s` : `${Math.round(b.worst)}ms`;
			return `<tr><td>${esc(k)}</td><td>${b.turns.toLocaleString()}</td><td>${b.strands}</td>
			<td><div class="bar" style="width:${pct.toFixed(0)}%"></div><span>${rate}%</span></td><td>${worst}</td></tr>`;
		})
		.join("\n");

	const strandRows = real
		.sort((a, b) => (b.ttok1Ms ?? 0) - (a.ttok1Ms ?? 0))
		.slice(0, 14)
		.map(t => {
			const first = esc((t.firstBlock?.text ?? "").replace(/\n/g, "\\n").slice(0, 40));
			const gap = (t.ttok1Ms ?? 0) >= 10_000 ? `${((t.ttok1Ms ?? 0) / 1000).toFixed(1)}s` : `${Math.round(t.ttok1Ms ?? 0)}ms`;
			return `<tr><td>${new Date(t.startedAt).toISOString().slice(0, 16).replace("T", " ")}</td>
			<td class="mono">${first}</td><td class="badge ${t.firstBlock?.type === "thinking" ? "think" : "text"}">${t.firstBlock?.type ?? "?"}</td>
			<td>${gap}</td><td>${esc(`${t.provider}/${t.model}`)}</td></tr>`;
		})
		.join("\n");

	return `<!doctype html>
<html><head><meta charset="utf-8"><title>absurd-ttst</title>
<style>
  :root { --bg:#0a0c10; --panel:#11141a; --edge:#1c2230; --fg:#c9d1d9; --dim:#7d8590; --acc:#ff5c8a; --think:#a371f7; --ok:#3fb950; --warn:#d29922; }
  * { box-sizing:border-box; }
  body { background:var(--bg); color:var(--fg); font:14px/1.45 ui-monospace,monospace; margin:0; padding:28px; }
  h1 { font-size:22px; margin:0 0 4px; } h1 .wtf { color:var(--acc); }
  h2 { font-size:15px; color:var(--dim); margin:28px 0 10px; text-transform:uppercase; letter-spacing:.08em; }
  .sub { color:var(--dim); margin-bottom:20px; }
  .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(180px,1fr)); gap:12px; margin:16px 0; }
  .card { background:var(--panel); border:1px solid var(--edge); border-radius:8px; padding:14px 16px; }
  .card .n { font-size:26px; font-weight:700; } .card .l { color:var(--dim); font-size:11px; text-transform:uppercase; letter-spacing:.08em; }
  table { width:100%; border-collapse:collapse; margin:10px 0 22px; }
  th { text-align:left; color:var(--dim); font-size:11px; text-transform:uppercase; letter-spacing:.08em; border-bottom:1px solid var(--edge); padding:6px 10px; }
  td { padding:6px 10px; border-bottom:1px solid #141922; }
  .bar { display:inline-block; height:10px; background:var(--acc); border-radius:3px; min-width:2px; margin-right:8px; vertical-align:middle; }
  .mono { font-family:inherit; color:var(--fg); }
  .badge { font-size:11px; padding:2px 8px; border-radius:10px; }
  .badge.think { background:#2a2050; color:var(--think); } .badge.text { background:#1c2a1c; color:var(--ok); }
  pre { background:var(--panel); border:1px solid var(--edge); border-radius:8px; padding:14px; overflow-x:auto; white-space:pre-wrap; }
  .prove { color:var(--ok); font-weight:700; } .refute { color:var(--acc); font-weight:700; }
</style></head><body>
<h1>absurd<span class="wtf">-ttst</span> <span style="color:var(--dim);font-weight:400">— time-to-second-token, the statistic nobody tracks</span></h1>
<div class="sub">hyper-obtuse instrument · corpus re-scanned live · ${new Date().toISOString().slice(0, 19)}Z · geode pen · PRIVATE</div>
<div class="grid">
  <div class="card"><div class="n">${files}</div><div class="l">session files</div></div>
  <div class="card"><div class="n">${turns.length.toLocaleString()}</div><div class="l">assistant turns</div></div>
  <div class="card"><div class="n">${measurable.length.toLocaleString()}</div><div class="l">measurable (≥2 blocks)</div></div>
  <div class="card"><div class="n" style="color:var(--acc)">${real.length}</div><div class="l">real strand turns</div></div>
  <div class="card"><div class="n">${turns.filter(t => t.stranded).length}</div><div class="l">strand candidates (incl. single-block noise)</div></div>
</div>
<h2>strand rate per model (the "which provider strands" multi-arm)</h2>
<table><tr><th>provider/model</th><th>turns</th><th>strands</th><th>rate</th><th>worst gap</th></tr>${rows}</table>
<h2>worst stranded-first-token turns</h2>
<table><tr><th>when</th><th>first token</th><th>channel</th><th>tok0→tok1</th><th>provider/model</th></tr>${strandRows}</table>
<h2>the six proof experiments</h2>
<pre>${esc(expText).replace(/PROVEN/g, '<span class="prove">PROVEN</span>').replace(/REFUTED/g, '<span class="refute">REFUTED</span>')}</pre>
<h2>forensics narrative</h2>
<pre>${esc(forensics.text).replace(/PROVEN/g, '<span class="prove">PROVEN</span>').replace(/REFUTED/g, '<span class="refute">REFUTED</span>')}</pre>
</body></html>`;
}

Bun.serve({
	port,
	hostname: "0.0.0.0",
	fetch(req) {
		const url = new URL(req.url);
		if (url.pathname === "/refresh") {
			corpus(true);
			return new Response(render(), { headers: { "content-type": "text/html" } });
		}
		return new Response(render(), { headers: { "content-type": "text/html" } });
	},
});
console.log(`absurd-ttst daemon: http://0.0.0.0:${port} (refresh: /refresh)`);