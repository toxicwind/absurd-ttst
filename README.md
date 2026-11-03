# absurd-ttst — the hyper-obtuse instrument

> **PRIVATE. geode pen.** The industry is hoisted by its own petard: streaming
> got so complex (thinking channels, deobfuscation holds, provider buffering,
> SSE parsing, summary folding) that an absurd statistic — **time-to-second-
> token** — became load-bearing. The 98% never tracks it. The 2% (us, tau
> owners) does. This product exists to **PROVE** what causes the stranded
> first token / 6s inter-token gap, per provider/model, with omp-wtf-grade
> detail.

## The six hypotheses (forensics targets)

| # | Hypothesis | Mechanism | Verdict |
|---|---|---|---|
| H1 | deobf hold | `stripPendingSecretPlaceholderSuffix` withholds the trailing partial token from streamed deltas | TBD |
| H2 | provider buffering | provider/SSE proxy buffers the first chunk(s) before delivery | TBD |
| H3 | TUI render | the render path strands the first token into its own block | TBD |
| H4 | SSE parse | decoder splits a partial SSE frame, emitting a phantom early token | TBD |
| H5 | thinking strand | the stranded token is a thinking token; thinking channels strand visibly during "Working" | TBD |
| H6 | summary-fold withhold | reasoning-summary folding withholds then replays, creating the gap | TBD |

## The commands

- `absurd-ttst scan` — parse every tau/kappa session log → per-turn TTST
  records (tok0/tok1/worstGap/p50/p90) attributed per provider/model
- `absurd-ttst forensics` — prove/disprove the six hypotheses against live
  strand data
- `absurd-ttst all` — human report
- `absurd-ttst-daemon --port 25292` — dark HTML surface: gap histograms per
  provider over time (omp-wtf aesthetic)

## Session-log contract

tau logs `type:"message"` events with `message.role`, `content[]` blocks
(text/thinking/toolCall), `timestamp` (ISO), `message.timestamp` (epoch ms).
The strand signature: an assistant turn whose FIRST content block renders as
an isolated short token (e.g. `A`, `The`) followed by a multi-second gap.

## Forensics results (2026-11-03, corpus = 675 sessions / 97,861 turns / 57,250 measurable)

The six binary experiments (data/experiments.jsonl):

| Exp | Hypothesis | Verdict | Proof |
|---|---|---|---|
| E1 | H2 provider buffering (multi-arm: 19 providers + 5 eras) | **REFUTED as sole cause; PROVEN as concentration** | strand rates span 0.00%–0.92% per model; glm-5.3-flash = 0/7,428 vs deepseek-v4-flash 4/18,782 — the stall is per-model transport, not global |
| E2 | H5 thinking strand | **PROVEN for thinking-first strands (20/38 real)** | thinking-first strand avg gap 17.5s; 9/20 have >4s residual AFTER discounting streaming time = the stall is INSIDE provider reasoning, invisible to any log |
| E3 | H1 deobf hold | **REFUTED** | 0/87 strand turns carry `$`; code truth: hold runs only on side-request path |
| E4 | H4 SSE parse | **REFUTED (1/87 = noise)** | the lone fragment "ellsells" is one turn on nemotron-3.5-lightning:free — a decoder frame-split ONCE in a month, not the strand |
| E5 | H6 summary-fold | **REFUTED** | fold-shape = 1% of thinking-first turns; strand turns do NOT show fold-replay |
| E6 | H3 TUI render | **PROVEN EXONERATED** | all 87 strands exist in logs written pre-render; the TUI cannot cause what the log already recorded |

**The verdict: the stranded first token is a PROVIDER-SIDE reasoning stall** —
thinking channels deliver tok0, then the model's server-side reasoning keeps
running (5-230s) before tok1 arrives. tau renders the isolated token, "Working"
spins, and NOTHING in the industry records this per-turn. Now we do.
