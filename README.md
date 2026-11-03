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
