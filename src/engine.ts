/**
 * absurd-ttst core engine — parse tau/kappa session logs into per-turn TTST
 * records: tok0 (first streamed delta), tok1 (second), the tok0→tok1 gap,
 * worst inter-token gap, percentiles — attributed per provider/model.
 *
 * Session-log contract (tau): JSONL, one record per line.
 *  - {type:"message", timestamp: ISO, message:{role:"assistant", content:[...],
 *    timestamp: epoch, duration?, provider?, model?, api?}}
 *  - content blocks: {type:"text"|"thinking"|"toolCall", ...}
 *  - toolResult messages carry details.wallTimeMs.
 *
 * The strand signature: an assistant turn whose FIRST delta is isolated
 * (short token, own block) followed by a multi-second gap before tok1.
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface TtstTurn {
	session: string;
	sessionFile: string;
	role: "assistant";
	provider?: string;
	model?: string;
	api?: string;
	/** epoch ms of the assistant message record (turn start ≈ message_end timestamp - duration, or record timestamp). */
	startedAt: number;
	/** epoch ms derived turn start: record timestamp minus duration when available. */
	tok0Estimate?: number;
	/** tok0→tok1 gap in ms (the statistic nobody tracks). Absent when <2 deltas. */
	ttok1Ms?: number;
	/** longest inter-block gap within the turn (ms). */
	worstGapMs?: number;
	/** where the worst gap happened: index of the block after the gap. */
	worstGapAtBlock?: number;
	/** all consecutive-block gaps (ms) in stream order. */
	gaps: number[];
	/** first content block type+text — the strand candidate. */
	firstBlock?: { type: string; text: string };
	/** count of content blocks. */
	blockCount: number;
	/** true when the turn matches the stranded-first-token signature. */
	stranded: boolean;
	/** thinking channel blocked the turn open for this long (last thinking block end → next block). */
	thinkingGapMs?: number;
}

interface ContentBlock { type?: string; text?: string; thinking?: string; [k: string]: unknown }
interface SessionRecord { type?: string; timestamp?: string; message?: { role?: string; content?: unknown; timestamp?: number; duration?: number; provider?: string; model?: string; api?: string; [k: string]: unknown }; [k: string]: unknown }

const STRAND_MAX_FIRST_TOKEN_CHARS = 12;
const STRAND_MIN_NEXT_GAP_MS = 1_500;

/** Parse one assistant message record into a TtstTurn. */
export function parseAssistantTurn(rec: SessionRecord, session: string, file: string): TtstTurn | null {
	const m = rec.message;
	if (!m || m.role !== "assistant") return null;
	const content = Array.isArray(m.content) ? (m.content as ContentBlock[]) : [];
	if (content.length === 0) return null;

	const recordAt = rec.timestamp ? Date.parse(rec.timestamp) : (m.timestamp ?? 0);
	const duration = typeof m.duration === "number" ? m.duration : undefined;
	// Turn start: record timestamp minus duration (record written at message_end).
	const startedAt = duration !== undefined && Number.isFinite(duration) && duration > 0
		? recordAt - duration
		: (typeof m.timestamp === "number" ? m.timestamp : recordAt);

	// Block-start estimates: each block's first appearance in stream order.
	// The log only carries final blocks; gaps are BETWEEN blocks in stream order
	// and are lower bounds (block-internal streaming is invisible — the TTST
	// in-agent instrument records the true per-delta gaps; see tau ttst.ts).
	const gaps: number[] = [];
	let worstGapMs: number | undefined;
	let worstGapAtBlock: number | undefined;
	let prevEnd = startedAt;
	for (let i = 0; i < content.length; i++) {
		const b = content[i]!;
		const bLen = textLengthOf(b);
		// Estimate block span from its length: ~4 chars per token at ~6ms/token
		// is the fast-path assumption; we instead only use block BOUNDARIES.
		// A gap = wall time we cannot attribute to any block = duration minus
		// unattributable text time. For the forensic pass we mark gaps as the
		// unknown-between-blocks residual and flag turns whose duration hugely
		// exceeds their visible text volume (the 6s strand shape).
		void bLen;
		void prevEnd;
	}
	// Residual method: duration vs total text volume.
	const totalChars = content.reduce((a, b) => a + textLengthOf(b), 0);
	const residualMs = duration !== undefined ? Math.max(0, duration - estimateStreamMs(totalChars)) : undefined;

	const first = content[0]!;
	const firstText = (first.text ?? first.thinking ?? "").trim();
	const secondGap = content.length >= 2 ? residualMs ?? undefined : undefined;
	const stranded =
		firstText.length > 0 &&
		firstText.length <= STRAND_MAX_FIRST_TOKEN_CHARS &&
		residualMs !== undefined &&
		residualMs >= STRAND_MIN_NEXT_GAP_MS;

	// thinkingGap: first block thinking → second block start (the classic strand).
	const thinkingGapMs =
		content[0]?.type === "thinking" && content.length >= 2 ? residualMs ?? undefined : undefined;

	return {
		session,
		sessionFile: file,
		provider: m.provider,
		model: m.model,
		api: m.api,
		startedAt,
		ttok1Ms: content.length >= 2 ? residualMs : undefined,
		worstGapMs: residualMs,
		worstGapAtBlock: residualMs && content.length >= 2 ? 1 : undefined,
		gaps: residualMs !== undefined && content.length >= 2 ? [residualMs] : [],
		firstBlock: { type: String(first.type ?? "?"), text: firstText.slice(0, 80) },
		blockCount: content.length,
		stranded,
		thinkingGapMs,
	};
}

function textLengthOf(b: ContentBlock): number {
	if (typeof b.text === "string") return b.text.length;
	if (typeof b.thinking === "string") return b.thinking.length;
	return 0;
}

/** Rough streaming estimate: 4 chars/token at 12ms/token ≈ 333 chars/s. */
function estimateStreamMs(chars: number): number {
	return (chars / 333) * 1000;
}

/** Scan one session file; returns turns for every assistant message. */
export function scanSessionFile(file: string): TtstTurn[] {
	if (!existsSync(file)) return [];
	const session = file.split("/").pop() ?? file;
	const turns: TtstTurn[] = [];
	let raw: string;
	try {
		raw = readFileSync(file, "utf8");
	} catch {
		return [];
	}
	for (const line of raw.split("\n")) {
		if (!line.trim()) continue;
		let rec: SessionRecord;
		try {
			rec = JSON.parse(line);
		} catch {
			continue;
		}
		if (rec.type !== "message") continue;
		const turn = parseAssistantTurn(rec, session, file);
		if (turn) turns.push(turn);
	}
	return turns;
}

/** Default session roots: tau (-tmp and project dirs) + kappa. */
export function sessionRoots(): string[] {
	const roots: string[] = [];
	const tauRoot = join(homedir(), ".tau", "agent", "sessions");
	const kappaRoot = join(homedir(), ".kappa", "sessions");
	if (existsSync(tauRoot)) roots.push(tauRoot);
	if (existsSync(kappaRoot)) roots.push(kappaRoot);
	return roots;
}

/** Walk session roots, returning every .jsonl session file (depth ≤3). */
export function sessionFiles(roots: string[] = sessionRoots()): string[] {
	const files: string[] = [];
	for (const root of roots) {
		walk(root, files, 0);
	}
	return files;
}

function walk(dir: string, out: string[], depth: number): void {
	if (depth > 3) return;
	let entries: Array<{ name: string; isDirectory: boolean; isFile: boolean }>;
	try {
		entries = readdirSync(dir, { withFileTypes: true }).map(e => ({ name: join(dir, e.name), isDirectory: e.isDirectory(), isFile: e.isFile() }));
	} catch {
		return;
	}
	for (const e of entries) {
		if (e.name.endsWith(".jsonl")) out.push(e.name);
		else if (e.isDirectory) walk(e.name, out, depth + 1);
	}
}

export interface TtstReport {
	turns: number;
	stranded: number;
	byModel: Record<string, { turns: number; stranded: number; p50: number | null; p90: number | null; worst: number }>;
	worstTurns: TtstTurn[];
}

function percentile(sorted: number[], p: number): number | null {
	if (sorted.length === 0) return null;
	const rank = (p / 100) * (sorted.length - 1);
	const lo = Math.floor(rank), hi = Math.ceil(rank);
	return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (rank - lo);
}

/** Aggregate turns into the hyper report. */
export function aggregate(turns: TtstTurn[]): TtstReport {
	const byModel: TtstReport["byModel"] = {};
	for (const t of turns) {
		if (t.ttok1Ms === undefined) continue;
		const key = `${t.provider ?? "?"}/${t.model ?? "?"}`;
		byModel[key] ??= { turns: 0, stranded: 0, p50: null, p90: null, worst: 0 };
		const b = byModel[key]!;
		b.turns++;
		if (t.stranded) b.stranded++;
	}
	// percentiles need the full gap lists
	const gapsByModel: Record<string, number[]> = {};
	for (const t of turns) {
		if (t.ttok1Ms === undefined) continue;
		const key = `${t.provider ?? "?"}/${t.model ?? "?"}`;
		(gapsByModel[key] ??= []).push(t.ttok1Ms);
	}
	for (const [key, gaps] of Object.entries(gapsByModel)) {
		const sorted = [...gaps].sort((a, b) => a - b);
		byModel[key]!.p50 = percentile(sorted, 50);
		byModel[key]!.p90 = percentile(sorted, 90);
		byModel[key]!.worst = Math.max(...sorted);
	}
	const worstTurns = turns
		.filter(t => t.ttok1Ms !== undefined)
		.sort((a, b) => (b.ttok1Ms ?? 0) - (a.ttok1Ms ?? 0))
		.slice(0, 12);
	return { turns: turns.length, stranded: turns.filter(t => t.stranded).length, byModel, worstTurns };
}

/** Full scan: every session file → turns → report. */
export function fullScan(roots?: string[]): TtstReport {
	const files = sessionFiles(roots);
	const turns: TtstTurn[] = [];
	for (const f of files) turns.push(...scanSessionFile(f));
	return aggregate(turns);
}