#!/usr/bin/env bun
/**
 * absurd-ttst CLI — the hyper-obtuse instrument.
 *
 *   absurd-ttst scan         per-turn TTST records attributed per provider/model
 *   absurd-ttst stranded     only the stranded-first-token turns (the 6s spike)
 *   absurd-ttst forensics    prove/disprove the six hypotheses (H1..H6)
 *   absurd-ttst all          full human report
 */
import { fullScan, sessionFiles, scanSessionFile, type TtstTurn } from "../src/engine.ts";
import { runForensics } from "../src/forensics.ts";
import { runAllExperiments } from "../src/experiments.ts";

const cmd = process.argv[2] ?? "all";

function fmtMs(ms: number | undefined | null): string {
	if (ms === undefined || ms === null) return "—";
	return ms >= 10_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`;
}

function printScan(): void {
	const files = sessionFiles();
	console.log(`scanning ${files.length} session files…`);
	const turns: TtstTurn[] = [];
	for (const f of files) turns.push(...scanSessionFile(f));
	const withGaps = turns.filter(t => t.ttok1Ms !== undefined);
	console.log(`assistant turns with ≥2 blocks: ${withGaps.length}/${turns.length}`);
	const byModel = new Map<string, { n: number; worst: number; stranded: number }>();
	for (const t of withGaps) {
		const key = `${t.provider ?? "?"}/${t.model ?? "?"}`;
		const b = byModel.get(key) ?? { n: 0, worst: 0, stranded: 0 };
		b.n++;
		b.worst = Math.max(b.worst, t.ttok1Ms ?? 0);
		if (t.stranded) b.stranded++;
		byModel.set(key, b);
	}
	for (const [key, b] of [...byModel].sort((a, c) => c[1].worst - a[1].worst)) {
		console.log(`  ${key.padEnd(48)} turns=${String(b.n).padEnd(6)} worst=${fmtMs(b.worst).padEnd(7)} stranded=${b.stranded}`);
	}
}

function printStranded(): void {
	const files = sessionFiles();
	const turns: TtstTurn[] = [];
	for (const f of files) turns.push(...scanSessionFile(f));
	const stranded = turns.filter(t => t.stranded).sort((a, b) => (b.ttok1Ms ?? 0) - (a.ttok1Ms ?? 0));
	console.log(`stranded-first-token turns: ${stranded.length}`);
	for (const t of stranded.slice(0, 20)) {
		console.log(`  ${new Date(t.startedAt).toISOString()}  ${t.provider}/${t.model}  gap=${fmtMs(t.ttok1Ms)}  first="${t.firstBlock?.text?.slice(0, 40)}" (${t.firstBlock?.type})  ${t.session.slice(0, 22)}`);
	}
}

function printForensics(): void {
	const files = sessionFiles();
	const turns: TtstTurn[] = [];
	for (const f of files) turns.push(...scanSessionFile(f));
	const report = runForensics(turns);
	console.log(report.text);
}

function printExperiments(): void {
	const files = sessionFiles();
	const turns: TtstTurn[] = [];
	for (const f of files) turns.push(...scanSessionFile(f));
	console.log(runAllExperiments(turns));
}

switch (cmd) {
	case "scan": printScan(); break;
	case "stranded": printStranded(); break;
	case "forensics": printForensics(); break;
	case "experiments": printExperiments(); break;
	case "all": printScan(); console.log(); printForensics(); console.log(); printExperiments(); break;
	default:
		console.error(`unknown: ${cmd} — use scan|stranded|forensics|experiments|all`);
		process.exit(2);
}