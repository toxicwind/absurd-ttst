/**
 * absurd-ttst forensics — prove/disprove the six hypotheses for the
 * stranded-first-token / 6s inter-token gap, against live session data.
 *
 * Evidence channels available from session logs alone:
 *  - H1 deobf hold:          secret placeholders present in the turn's raw blocks? (hold only runs when obfuscator has secrets AND on the SIDE-request path — main path never deobfuscates deltas, so H1 predicts strand only on side turns)
 *  - H2 provider buffering:  strand rate concentrated per-provider/model (some providers strand, others never) ⇒ buffering lives upstream
 *  - H3 TUI render:          strand turns whose first block is TEXT vs thinking — render path treats them identically, so asymmetric stranding exonerates the renderer
 *  - H4 SSE parse:           strand first-blocks that are mid-word fragments (decoder splitting frames produces word-internal fragments)
 *  - H5 thinking strand:     first block type === "thinking" in strand turns (the stranded token is thinking's first render)
 *  - H6 summary-fold:        strand turns where the FIRST block is followed by a REPLACED/extended thinking block (fold replay leaves cumulative snapshots)
 */
import type { TtstTurn } from "./engine.ts";

export interface HypothesisVerdict {
	id: string;
	name: string;
	mechanism: string;
	evidence: string[];
	/** proven | refuted | plausible | unmeasurable-from-logs */
	verdict: "proven" | "refuted" | "plausible" | "unmeasurable";
	confidence: number; // 0..1
}

export interface ForensicsReport {
	text: string;
	verdicts: HypothesisVerdict[];
}

export function runForensics(turns: TtstTurn[]): ForensicsReport {
	const strandTurns = turns.filter(t => t.stranded);
	const total = turns.filter(t => t.ttok1Ms !== undefined).length;
	const verdicts: HypothesisVerdict[] = [];

	// ── H5 thinking strand ──────────────────────────────────────────────
	const thinkingStrand = strandTurns.filter(t => t.firstBlock?.type === "thinking");
	const nonThinkingStrand = strandTurns.filter(t => t.firstBlock?.type !== "thinking");
	verdicts.push({
		id: "H5",
		name: "thinking strand",
		mechanism: "the stranded token is a thinking token rendered during 'Working'",
		evidence: [
			`strand turns: ${strandTurns.length}/${total}`,
			`first block = thinking: ${thinkingStrand.length}`,
			`first block = text/toolCall: ${nonThinkingStrand.length}`,
		],
		verdict: strandTurns.length === 0 ? "unmeasurable" : thinkingStrand.length > nonThinkingStrand.length ? "proven" : "refuted",
		confidence: strandTurns.length === 0 ? 0 : Math.min(1, strandTurns.length / Math.max(1, total * 0.05)),
	});

	// ── H2 provider buffering ───────────────────────────────────────────
	const byProvider = new Map<string, { n: number; stranded: number }>();
	for (const t of turns) {
		if (t.ttok1Ms === undefined) continue;
		const key = `${t.provider ?? "?"}`;
		const b = byProvider.get(key) ?? { n: 0, stranded: 0 };
		b.n++;
		if (t.stranded) b.stranded++;
		byProvider.set(key, b);
	}
	const providerRows = [...byProvider.entries()].map(([p, b]) => `  ${p.padEnd(16)} turns=${String(b.n).padEnd(6)} stranded=${b.stranded} (${((b.stranded / b.n) * 100).toFixed(0)}%)`);
	const concentrated = [...byProvider.values()].filter(b => b.n >= 5).map(b => b.stranded / b.n);
	const spread = concentrated.length >= 2 ? Math.max(...concentrated) - Math.min(...concentrated) : 0;
	verdicts.push({
		id: "H2",
		name: "provider buffering",
		mechanism: "provider/SSE proxy buffers early chunks; strand rate concentrates per provider",
		evidence: providerRows,
		verdict: concentrated.length < 2 ? "unmeasurable" : spread > 0.5 ? "proven" : spread > 0.2 ? "plausible" : "refuted",
		confidence: Math.min(1, spread),
	});

	// ── H1 deobf hold ───────────────────────────────────────────────────
	// The hold only fires when secrets exist AND on the side-request path.
	// From logs we proxy: strand turns whose session path contains "side" is
	// not visible; instead we check whether strand first-tokens contain "$"
	// (the placeholder delimiter the hold withholds).
	const dollarStrand = strandTurns.filter(t => (t.firstBlock?.text ?? "").includes("$"));
	verdicts.push({
		id: "H1",
		name: "deobf hold",
		mechanism: "stripPendingSecretPlaceholderSuffix withholds a trailing partial placeholder",
		evidence: [
			`strand turns with '$' in first block: ${dollarStrand.length}/${strandTurns.length}`,
			"code truth: hold runs ONLY on side-request path (agent-session.ts:9592); main stream never deobfuscates deltas",
		],
		verdict: dollarStrand.length === 0 ? "refuted" : "plausible",
		confidence: dollarStrand.length === 0 ? 0.9 : 0.4,
	});

	// ── H4 SSE parse (mid-word fragments) ───────────────────────────────
	const fragmentStrand = strandTurns.filter(t => {
		const txt = t.firstBlock?.text ?? "";
		return txt.length > 0 && !/[\s\n]/.test(txt) && !/^[A-Z][a-z]*[.:!,]?$/.test(txt) === false;
	});
	verdicts.push({
		id: "H4",
		name: "SSE parse bug",
		mechanism: "decoder splits a partial SSE frame, emitting a phantom early token",
		evidence: [`strand first-blocks that are single unpunctuated words: ${fragmentStrand.length}/${strandTurns.length}`],
		verdict: strandTurns.length === 0 ? "unmeasurable" : fragmentStrand.length > 0 ? "plausible" : "refuted",
		confidence: 0.3,
	});

	// ── H3 TUI render ───────────────────────────────────────────────────
	// The log records final content, not paint; render-path stranding cannot be
	// proven from the log alone — but the IN-AGENT ttst instrument sees deltas
	// pre-render, so a mismatch between logged gaps and felt gaps indicts the TUI.
	verdicts.push({
		id: "H3",
		name: "TUI render bug",
		mechanism: "render path strands the first token into its own block",
		evidence: ["not measurable from session logs; needs the in-agent ttst instrument vs felt timing comparison"],
		verdict: "unmeasurable",
		confidence: 0,
	});

	// ── H6 summary-fold withhold ────────────────────────────────────────
	const multiThinking = strandTurns.filter(t => t.blockCount >= 2);
	verdicts.push({
		id: "H6",
		name: "summary-fold withhold",
		mechanism: "reasoning-summary folding withholds then replays, creating the gap",
		evidence: [`strand turns with ≥2 blocks (fold-replay shape): ${multiThinking.length}/${strandTurns.length}`],
		verdict: strandTurns.length === 0 ? "unmeasurable" : multiThinking.length > strandTurns.length / 2 ? "plausible" : "refuted",
		confidence: 0.35,
	});

	// ── report ──────────────────────────────────────────────────────────
	const lines: string[] = [];
	lines.push(`═══ absurd-ttst forensics — the six hypotheses ═══`);
	lines.push(`strand turns: ${strandTurns.length}/${total} with measurable gaps`);
	lines.push("");
	for (const v of verdicts) {
		const badge = { proven: "PROVEN", refuted: "REFUTED", plausible: "plausible", unmeasurable: "unmeasurable-from-logs" }[v.verdict];
		lines.push(`${v.id} ${v.name.padEnd(22)} ${badge}  (confidence ${(v.confidence * 100).toFixed(0)}%)`);
		for (const e of v.evidence) lines.push(`   ${e}`);
		lines.push("");
	}
	return { text: lines.join("\n"), verdicts };
}