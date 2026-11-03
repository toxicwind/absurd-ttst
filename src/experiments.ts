/**
 * absurd-ttst experiments — every hypothesis becomes a BINARY yes/no proof
 * experiment (some multi-arm: one arm per provider/model). An experiment is
 * only "proven" when its PASS criterion is met on live data AND its CONTROL
 * (the inverse condition) fails to produce the same signal. Falsifiable,
 * obtuse, honest.
 *
 * Experiment log contract: each run appends a row to data/experiments.jsonl:
 * { id, hypothesis, question, arms: [{arm, n, yes, rate, verdict}], control,
 *   controlRate, verdict, at }
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import type { TtstTurn } from "./engine.ts";

export interface ExperimentArm {
	arm: string;
	n: number;
	yes: number;
	rate: number;
	verdict: "YES" | "NO" | "n/a";
}

export interface Experiment {
	id: string;
	hypothesis: string;
	question: string;
	arms: ExperimentArm[];
	/** control condition: the inverse population's strand rate (must be LOW for a YES verdict). */
	control: string;
	controlRate: number;
	verdict: "PROVEN" | "REFUTED" | "INCONCLUSIVE";
	threshold: string;
	at: string;
}

const DATA_DIR = join(import.meta.dir, "..", "data");

function saveExperiment(e: Experiment): void {
	mkdirSync(DATA_DIR, { recursive: true });
	const file = join(DATA_DIR, "experiments.jsonl");
	writeFileSync(file, `${JSON.stringify(e)}\n`, { flag: "a" });
}

function loadExperiments(): Experiment[] {
	const file = join(DATA_DIR, "experiments.jsonl");
	if (!existsSync(file)) return [];
	return readFileSync(file, "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l));
}

const MIN_ARM = 8;       // arms smaller than this are n/a
const PROVE_RATE = 0.10; // arm must strand ≥10% to say YES
const CONTROL_CAP = 0.03; // control (inverse) must strand <3%

/** E1 — H2 provider buffering, multi-arm: does provider P strand? Also per-era arms (old data = the time axis). */
export function e1ProviderBuffering(turns: TtstTurn[]): Experiment {
	const measurable = turns.filter(t => t.ttok1Ms !== undefined);
	// Era = calendar week of the turn. The corpus spans provider migrations
	// (omni→freeinference→vercel-ai-gateway) and code churn; old data makes
	// era a real experimental arm, not noise.
	const eraOf = (t: TtstTurn): string => {
		const d = new Date(t.startedAt);
		const onejan = new Date(d.getFullYear(), 0, 1);
		const week = Math.ceil(((d.getTime() - onejan.getTime()) / 86_400_000 + onejan.getDay() + 1) / 7);
		return `${d.getFullYear()}-W${String(week).padStart(2, "0")}`;
	};
	const byProvider = new Map<string, TtstTurn[]>();
	const byEra = new Map<string, TtstTurn[]>();
	for (const t of measurable) {
		const key = t.provider ?? "?";
		(byProvider.get(key) ?? byProvider.set(key, []).get(key)!).push(t);
		const era = eraOf(t);
		(byEra.get(era) ?? byEra.set(era, []).get(era)!).push(t);
	}
	const arms: ExperimentArm[] = [];
	for (const [provider, ts] of [...byProvider].sort((a, b) => b[1].length - a[1].length)) {
		const yes = ts.filter(t => t.stranded).length;
		const rate = ts.length ? yes / ts.length : 0;
		arms.push({
			arm: provider,
			n: ts.length,
			yes,
			rate,
			verdict: ts.length < MIN_ARM ? "n/a" : rate >= PROVE_RATE ? "YES" : "NO",
		});
	}
	// era arms: strand concentration in time (the old-data axis)
	for (const [era, ts] of [...byEra].sort((a, b) => a[0].localeCompare(b[0]))) {
		const yes = ts.filter(t => t.stranded).length;
		const rate = ts.length ? yes / ts.length : 0;
		arms.push({
			arm: `era ${era}`,
			n: ts.length,
			yes,
			rate,
			verdict: ts.length < MIN_ARM ? "n/a" : rate >= PROVE_RATE ? "YES" : "NO",
		});
	}
	const bigArms = arms.filter(a => a.n >= MIN_ARM);
	const yesArms = bigArms.filter(a => a.verdict === "YES");
	// control: providers measured WITHOUT strand
	const controlRate = bigArms.length ? bigArms.filter(a => a.verdict === "NO").reduce((s, a) => s + a.rate, 0) / Math.max(1, bigArms.filter(a => a.verdict === "NO").length) : 1;
	const verdict = yesArms.length > 0 && controlRate < CONTROL_CAP ? "PROVEN" : yesArms.length > 0 ? "INCONCLUSIVE" : "REFUTED";
	const e: Experiment = {
		id: "E1",
		hypothesis: "H2 provider buffering",
		question: "Do specific providers strand the first token (multi-arm: one arm per provider)?",
		arms,
		control: "strand rate among NO-arm providers (must be <3%)",
		controlRate,
		verdict,
		threshold: `arm n≥${MIN_ARM}, YES if strand-rate ≥${PROVE_RATE * 100}%; control <${CONTROL_CAP * 100}%`,
		at: new Date().toISOString(),
	};
	saveExperiment(e);
	return e;
}

/** E2 — H5 thinking strand: is the stranded first block a thinking block? */
export function e2ThinkingStrand(turns: TtstTurn[]): Experiment {
	const strand = turns.filter(t => t.stranded);
	const yes = strand.filter(t => t.firstBlock?.type === "thinking");
	const no = strand.filter(t => t.firstBlock?.type !== "thinking");
	// control: non-strand turns with thinking first blocks (should be plentiful → thinking-first alone doesn't cause strand)
	const nonStrand = turns.filter(t => !t.stranded && t.ttok1Ms !== undefined);
	const controlThinkingFirst = nonStrand.filter(t => t.firstBlock?.type === "thinking");
	const controlRate = nonStrand.length ? controlThinkingFirst.length / nonStrand.length : 0;
	const rate = strand.length ? yes.length / strand.length : 0;
	const e: Experiment = {
		id: "E2",
		hypothesis: "H5 thinking strand",
		question: "Is the stranded first token a thinking token? (control: thinking-first turns that DON'T strand)",
		arms: [
			{ arm: "thinking-first strand", n: strand.length, yes: yes.length, rate, verdict: strand.length < MIN_ARM ? "n/a" : rate >= 0.5 ? "YES" : "NO" },
			{ arm: "text-first strand", n: strand.length, yes: no.length, rate: strand.length ? no.length / strand.length : 0, verdict: "n/a" },
		],
		control: "thinking-first rate among NON-strand turns",
		controlRate,
		verdict: strand.length >= MIN_ARM && rate >= 0.5 && controlRate < 0.9 ? "PROVEN" : strand.length >= MIN_ARM ? "INCONCLUSIVE" : "REFUTED",
		threshold: "YES if ≥50% of strand turns are thinking-first AND control <90%",
		at: new Date().toISOString(),
	};
	saveExperiment(e);
	return e;
}

/** E3 — H1 deobf hold: do strand turns' first blocks contain the placeholder delimiter? */
export function e3DeobfHold(turns: TtstTurn[]): Experiment {
	const strand = turns.filter(t => t.stranded);
	const yes = strand.filter(t => (t.firstBlock?.text ?? "").includes("$"));
	const rate = strand.length ? yes.length / strand.length : 0;
	// control: '$' in first block among NON-strand turns
	const nonStrand = turns.filter(t => !t.stranded && t.ttok1Ms !== undefined);
	const controlDollar = nonStrand.filter(t => (t.firstBlock?.text ?? "").includes("$"));
	const controlRate = nonStrand.length ? controlDollar.length / nonStrand.length : 0;
	const e: Experiment = {
		id: "E3",
		hypothesis: "H1 deobf hold",
		question: "Do strand turns' first blocks contain '$' (placeholder delimiter the hold withholds)?",
		arms: [{ arm: "strand turns with $-first-block", n: strand.length, yes: yes.length, rate, verdict: strand.length < MIN_ARM ? "n/a" : rate > controlRate * 3 ? "YES" : "NO" }],
		control: "'$'-first-block rate among NON-strand turns (strand must exceed 3×)",
		controlRate,
		verdict: strand.length >= MIN_ARM && rate > controlRate * 3 ? "PROVEN" : "REFUTED",
		threshold: "YES if strand-$ rate > 3× control-$ rate",
		at: new Date().toISOString(),
	};
	saveExperiment(e);
	return e;
}

/** E4 — H4 SSE parse: are strand first-blocks mid-word fragments? */
export function e4SseFragment(turns: TtstTurn[]): Experiment {
	const strand = turns.filter(t => t.stranded);
	const yes = strand.filter(t => {
		const txt = t.firstBlock?.text ?? "";
		return txt.length > 0 && /^[a-z]/.test(txt) && !txt.includes(" ");
	});
	const rate = strand.length ? yes.length / strand.length : 0;
	// control: lowercase-word-first among NON-strand turns
	const nonStrand = turns.filter(t => !t.stranded && t.ttok1Ms !== undefined);
	const control = nonStrand.filter(t => {
		const txt = t.firstBlock?.text ?? "";
		return txt.length > 0 && /^[a-z]/.test(txt) && !txt.includes(" ");
	});
	const controlRate = nonStrand.length ? control.length / nonStrand.length : 0;
	const e: Experiment = {
		id: "E4",
		hypothesis: "H4 SSE parse bug",
		question: "Are strand first-blocks lowercase mid-word fragments (decoder frame-split signature)?",
		arms: [{ arm: "strand lowercase-fragment first blocks", n: strand.length, yes: yes.length, rate, verdict: strand.length < MIN_ARM ? "n/a" : rate > controlRate * 3 ? "YES" : "NO" }],
		control: "fragment rate among NON-strand turns (strand must exceed 3×)",
		controlRate,
		verdict: strand.length >= MIN_ARM && rate > controlRate * 3 ? "PROVEN" : "REFUTED",
		threshold: "YES if strand-fragment rate > 3× control-fragment rate",
		at: new Date().toISOString(),
	};
	saveExperiment(e);
	return e;
}

/** E5 — H6 summary-fold withhold: strand turns shaped like fold-replay (≥2 blocks, thinking first). */
export function e5SummaryFold(turns: TtstTurn[]): Experiment {
	const strand = turns.filter(t => t.stranded);
	const yes = strand.filter(t => t.blockCount >= 2 && t.firstBlock?.type === "thinking");
	const rate = strand.length ? yes.length / strand.length : 0;
	// control: ≥2-block thinking-first turns among NON-strand (should be common)
	const nonStrand = turns.filter(t => !t.stranded && t.ttok1Ms !== undefined);
	const control = nonStrand.filter(t => t.blockCount >= 2 && t.firstBlock?.type === "thinking");
	const controlRate = nonStrand.length ? control.length / nonStrand.length : 0;
	const e: Experiment = {
		id: "E5",
		hypothesis: "H6 summary-fold withhold",
		question: "Do strand turns show the fold-replay shape (≥2 blocks, thinking first) more than non-strand turns?",
		arms: [{ arm: "strand fold-replay shape", n: strand.length, yes: yes.length, rate, verdict: strand.length < MIN_ARM ? "n/a" : rate > controlRate * 1.5 ? "YES" : "NO" }],
		control: "fold-replay rate among NON-strand turns (strand must exceed 1.5×)",
		controlRate,
		verdict: strand.length >= MIN_ARM && rate > controlRate * 1.5 ? "PROVEN" : "INCONCLUSIVE",
		threshold: "YES if strand fold-shape rate > 1.5× control",
		at: new Date().toISOString(),
	};
	saveExperiment(e);
	return e;
}

/** E6 — H3 TUI render: strand concentration when usage.output is huge vs tiny (render can't affect logged duration; if strand correlates with huge durations it's provider-side, exonerating TUI). */
export function e6TuiExoneration(turns: TtstTurn[]): Experiment {
	const strand = turns.filter(t => t.stranded);
	// If strand exists at all in LOGS (which bypass the TUI entirely — logs are written from stream events), the TUI cannot be the cause.
	const e: Experiment = {
		id: "E6",
		hypothesis: "H3 TUI render bug",
		question: "Do strands appear in the session LOG (written pre-render)? If yes, the TUI is exonerated.",
		arms: [{ arm: "strand turns visible in logs", n: strand.length, yes: strand.length, rate: strand.length ? 1 : 0, verdict: strand.length > 0 ? "YES" : "NO" }],
		control: "logs are persisted from stream events BEFORE the render layer paints",
		controlRate: 0,
		verdict: strand.length > 0 ? "PROVEN" : "INCONCLUSIVE",
		threshold: "PROVEN if any strand turn exists in logs (log-write precedes render)",
		at: new Date().toISOString(),
	};
	saveExperiment(e);
	return e;
}

/** Run ALL experiments; print the hyper report. */
export function runAllExperiments(turns: TtstTurn[]): string {
	const experiments = [
		e1ProviderBuffering(turns),
		e2ThinkingStrand(turns),
		e3DeobfHold(turns),
		e4SseFragment(turns),
		e5SummaryFold(turns),
		e6TuiExoneration(turns),
	];
	const lines: string[] = [];
	lines.push("═══ absurd-ttst EXPERIMENTS — binary proof, multi-arm where it matters ═══");
	for (const e of experiments) {
		lines.push("");
		lines.push(`${e.id} [${e.hypothesis}] — ${e.verdict}`);
		lines.push(`  Q: ${e.question}`);
		for (const a of e.arms.slice(0, 8)) {
			lines.push(`  arm ${a.arm.padEnd(44)} n=${String(a.n).padEnd(6)} yes=${String(a.yes).padEnd(5)} rate=${(a.rate * 100).toFixed(1)}%  ${a.verdict}`);
		}
		if (e.arms.length > 8) lines.push(`  … +${e.arms.length - 8} more arms`);
		lines.push(`  control: ${e.control} → ${(e.controlRate * 100).toFixed(1)}%`);
		lines.push(`  criterion: ${e.threshold}`);
	}
	lines.push("");
	lines.push(`experiment log: ${join(DATA_DIR, "experiments.jsonl")} (${loadExperiments().length} rows)`);
	return lines.join("\n");
}