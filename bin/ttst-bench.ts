#!/usr/bin/env bun
/**
 * ttst-bench — the LIVE wire probe: same prompt → same provider/model, N runs,
 * SSE timed per token. This is the honest benchmark (no TUI in the loop): we
 * speak to the provider directly, measure tok0→tok1 per run, split by agent
 * lane ONLY IF the lanes differ (tau: deepseek-v4-flash:low; kappa: qwen3.6-35b
 * + glm-5.3-flash). tau vs kappa = the two lanes' TTST side-by-side.
 *
 *   ttst-bench --runs 6                       # both lanes
 *   ttst-bench --model glm-5.3-flash --runs 4
 */
import { readFileSync } from "node:fs";

const args = process.argv.slice(2);
const runs = (() => { const i = args.indexOf("--runs"); return i >= 0 ? Number(args[i + 1]) || 6 : 6; })();
const modelArg = (() => { const i = args.indexOf("--model"); return i >= 0 ? args[i + 1] : undefined; })();

const apiKey = process.env.FREEINFERENCE_API_KEY ?? (() => {
	try {
		const out = Bun.spawnSync(["secretsmith", "get", "FREEINFERENCE_API_KEY"], { env: { ...process.env, DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS ?? "unix:path=/run/user/1000/bus" } });
		return out.stdout.toString().trim().split("\n").find(l => l.startsWith("secret:"))?.slice("secret: ".length);
	} catch { return undefined; }
})();
if (!apiKey) { console.error("no FREEINFERENCE_API_KEY"); process.exit(1); }

const PROMPTS = [
	"Reply with exactly one word: ping",
	"Say 'ready' then a semicolon, nothing else",
	"Count 1 to 5 comma-separated, no other text",
];

interface RunRecord { lane: string; model: string; run: number; ttstMs: number | undefined; ttok1Ms: number | undefined; tokens: number; worstGapMs: number; totalTimeMs: number; }

async function runOnce(model: string, prompt: string, lane: string, run: number): Promise<RunRecord> {
	const t0 = performance.now();
	const res = await fetch("https://freeinference.org/v1/chat/completions", {
		method: "POST",
		headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}`, "user-agent": "ttst-bench/0.1" },
		body: JSON.stringify({
			model,
			messages: [{ role: "user", content: prompt }],
			stream: true,
			max_tokens: 2000,
		}),
	});
	if (!res.ok || !res.body) {
		console.error(`HTTP ${res.status} on ${model}`);
		return { lane, model, run, ttstMs: undefined, ttok1Ms: undefined, tokens: 0, worstGapMs: 0, totalTimeMs: 0 };
	}
	let tok0: number | undefined, tok1: number | undefined, prev: number | undefined, worst = 0, tokens = 0;
	const reader = res.body.getReader();
	const dec = new TextDecoder();
	let buf = "";
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		buf += dec.decode(value, { stream: true });
		for (const line of buf.split("\n")) {
			const s = line.trim();
			if (!s.startsWith("data: ") || s === "data: [DONE]") continue;
			try {
				const j = JSON.parse(s.slice(6));
				const delta = j.choices?.[0]?.delta;
				const piece = (delta?.content ?? "") + (delta?.reasoning_content ?? "");
				if (piece.length === 0) continue;
				const now = performance.now();
				tokens++;
				if (tok0 === undefined) tok0 = now;
				else if (tok1 === undefined) tok1 = now;
				if (prev !== undefined) worst = Math.max(worst, Math.round(now - prev));
				prev = now;
			} catch {}
		}
		buf = buf.slice(buf.lastIndexOf("\n") + 1);
	}
	const end = performance.now();
	return {
		lane, model, run,
		ttstMs: tok0 !== undefined ? Math.round(tok0 - t0) : undefined,
		ttok1Ms: tok1 !== undefined && tok0 !== undefined ? Math.round(tok1 - tok0) : undefined,
		tokens,
		worstGapMs: worst,
		totalTimeMs: Math.round(end - t0),
	};
}

const LANES: Array<{ lane: string; model: string }> = modelArg
	? [{ lane: "custom", model: modelArg }]
	: [
		{ lane: "tau-default", model: "deepseek-v4-flash" },
		{ lane: "kappa-chat", model: "qwen3.6-35b" },
		{ lane: "kappa-light", model: "glm-5.3-flash" },
	];

const records: RunRecord[] = [];
for (const { lane, model } of LANES) {
	for (let i = 0; i < runs; i++) {
		const prompt = PROMPTS[i % PROMPTS.length]!;
		const r = await runOnce(model, prompt, lane, i + 1);
		records.push(r);
		const ttst = r.ttstMs !== undefined ? `${r.ttstMs}ms` : "FAIL";
		const ttok1 = r.ttok1Ms !== undefined ? `${r.ttok1Ms}ms` : "—";
		console.log(`${lane.padEnd(14)} ${model.padEnd(22)} run${r.run}  ttst=${ttst.padStart(7)}  tok0→tok1=${ttok1.padStart(7)}  worst=${String(r.worstGapMs).padStart(6)}ms  tokens=${r.tokens}`);
		await Bun.sleep(400);
	}
}

// summary
console.log("\n═══ lane summary (TTST = time-to-first-token-wire, TTOK1 = the statistic nobody tracks) ═══");
const byLane = new Map<string, RunRecord[]>();
for (const r of records) (byLane.get(r.lane) ?? byLane.set(r.lane, []).get(r.lane)!).push(r);
for (const [lane, rs] of byLane) {
	const ok = rs.filter(r => r.ttok1Ms !== undefined);
	const g1 = rs.map(r => r.ttstMs ?? 0).sort((a, b) => a - b);
	const g2 = ok.map(r => r.ttok1Ms ?? 0).sort((a, b) => a - b);
	const model = rs[0]?.model ?? "?";
	console.log(`${lane.padEnd(14)} (${model})  ttst p50=${g1[Math.floor(g1.length / 2)]}ms  tok0→tok1 p50=${g2[Math.floor(g2.length / 2)] ?? "—"}ms  worst=${g2[g2.length - 1] ?? "—"}ms  n=${rs.length}`);
}
