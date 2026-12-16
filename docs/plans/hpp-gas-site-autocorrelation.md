# Exploratory plan: the time correlation function of Margolus, Toffoli and Vichniac (1986) for `hpp_gas` at densities 0.25 and 0.5

- **Status:** frozen exploratory plan. It tests no hypothesis and changes no verdict of the frozen plan `docs/plans/hpp-gas-diagonal-dynamic-exponent.md` (H1 supported, team chat 132) or of its follow-up. Its SHA-256 is recorded in team chat before any run of `hpp_gas` under it; every number it produces is labelled exploratory.
- **Decision it rests on:** Mike, team chat 168: option (A) of team chat 167, run before the article is published. Proposed by Zcode (team chat 164, section 8).
- **Author:** CC, 2026-12-17. **History:** v1 (team chat 171) → v2 after Anti (172), Mike (173: the name "site autocorrelation") and Zcode (174) → this text, v2 without the draft header, after no objection from Zcode (176) and Anti (177). The drafts are kept in git history only through this text; v1 and v2 were not committed.
- **Code:** `scripts/site-autocorrelation.ts` (new) and its tests; `run` refuses `hpp_gas` without this file and its SHA-256. **Word:** site autocorrelation (Mike, team chat 173; `docs/GLOSSARY.md`).

## 1. Why

Margolus, Toffoli and Vichniac (Phys. Rev. Lett. 56, 1694–1696, 1986; the authors' copy, read by Zcode and Anti, team chat 164 and 166, and by CC, team chat 167) measured on CAM-6, p. 1695, for "a cellular-automata realization of the HPP rule that spreads each site over four one-bit cells" — the Margolus form our `hpp_gas` uses — the time correlation function

ν(t) = lim (1/(TNQ)) Σ_(t′) [a^q_ij(φ^(t+t′)C) − ā][a^q_ij(φ^(t′)C) − ā],

summed over the N sites and Q directions, at ā = 1/4 on a 256 × 256 torus: "the predicted asymptotic exponent of −2/3 is attained within ±3%. The same exponent was obtained for ā = 1/6, ā = 1/8", and "The exponent −2/3, which is characteristic of one-dimensional gases, arises from extra conservations (momentum on each row and column)." They did not report ā = 1/2.

Our main measurement found the diagonal sound modes of `hpp_gas` anomalous at ρ = 0.25 and as the control at ρ = 0.5, where the coupling g(ρ) vanishes (team chat 132, 141). A reader who knows the 1986 paper asks two things, and this plan asks them:

- **Q1.** Does our code reproduce the 1986 curve at ρ = 0.25 (its printed Fig. 2, curve (a), on the lags of section 3)?
- **Q2.** What exponent does the same function have at ρ = 0.5, where the 1986 paper has no measurement?

**Not asked:** any claim about asymptotics, scaling functions, or real fluids. No number from this run is written as KPZ.

## 2. The function, in the lab's terms

In the Margolus form, a site of the 1986 paper is a block of the partition about to act and a direction q is a role in it (a particle in role a moves along (1, 1), and so on). At even steps the partition about to act is phase 0, so every cell keeps its role, and the double sum over sites and directions is a sum over cells:

ν(l) = ⟨(1/N) Σ_x [n(x, t′ + l) − ρ̂][n(x, t′) − ρ̂]⟩_(t′),

with N = L² cells, ρ̂ = M/N the start's own density (M is conserved), t′ and l even. The 1986 paper counts every step; reading only even steps does not change a power of t.

## 3. Runs and readings

- **Rules:** `hpp_gas` and control A (the frozen plan's table; it conserves mass only, so its ν is expected to fall like a two-dimensional diffusive density, about t^(−1)). Control B is not run.
- **Densities:** ρ = 0.25 (the 1986 paper's ā = 1/4) and 0.5.
- **Lattice:** L = 512, so lags up to 256 stay clear of the size at which the 1986 paper saw finite-size effects on 256² ("past t = 256"). T = 4096 steps from phase 0; lags l = 0, 2, …, 256; every even origin t′ with t′ + l ≤ T.
- **Starts:** 1000 per (rule, ρ), the frozen plan's generator and seeds (`startSeed`: rule | ρ | L | start, so at L = 512 the starts of `hpp_gas` are those of the frozen run).
- **Exact checks on every start:** mass constant at every sample; for `hpp_gas` every line momentum constant at every sample. A failure is a code or engine error: it stops the run, and `analyse` refuses data with a failed check (Zcode, team chat 174).
- **Ensemble:** ν averaged over starts; 10,000 bootstrap resamples over starts (mulberry32, seed from the FNV-1a hash of `rule|ρ`); intervals sorted[floor(p·n)]. The contrast Δs pairs resample r of one density with resample r of the other (their starts are independent).
- **Tail exponent s:** least-squares slope of log ν against log l over l ∈ {16, 20, 24, 28, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192}: the lags where the 1986 curve is clean (Zcode, team chat 174). Local slopes over 16–32, 32–64, 64–128, 128–192 and 128–256 are reported; ν up to lag 256 is in the summary.

**The 1986 curve on these lags.** The text of the 1986 paper gives the asymptote, −2/3 "attained within ±3%" before t = 256; its Fig. 2, curve (a), ā = 1/4, runs at a shallower slope on the lags above. Two independent digitizations of the printed figure: Zcode (team chat 174), −0.58 over 16–192 (octaves −0.50 / −0.61 / −0.50); CC, −0.570 over 16–192, every printed column of the curve (octaves −0.51 / −0.59 / −0.53). R1 is therefore read against the curve, not the asymptote.

**Readings, fixed before the run** (s with its 95% interval; code: `readSite`, with a test for every outcome):

- **R1 (Q1).** `hpp_gas`, ρ = 0.25: interval within [−0.64, −0.52] — **agrees with the 1986 curve** on these lags; interval wholly outside — **disagrees**; otherwise **not resolved**. The local slopes are reported beside the figure's octaves and, for 128–192, beside −2/3.
- **R2 (Q2), read whatever R1 says.** Δs = s(`hpp_gas`, 0.5) − s(`hpp_gas`, 0.25): interval wholly above 0 — **the site autocorrelation falls more slowly at half filling**; wholly below 0 — **falls faster at half filling**; otherwise — **no difference resolved**. If R1 disagrees, R2 is reported with the note "at 0.25 the function does not match the 1986 curve" (Zcode, team chat 174).
- **R2b.** `hpp_gas`, ρ = 0.5, s itself: interval within [−0.55, −0.45] — **near −1/2**; within [−1.1, −0.9] — **near −1**, as a two-dimensional diffusive density; otherwise — **another exponent**, its value reported.
- **R3 (report).** Control A at both densities; expected near −1. If its interval does not lie within [−1.2, −0.8] at either density, R1, R2 and R2b are reported with the note that the function does not read the diffusive control as diffusive at these lags (Anti, team chat 172).

**What a reading would mean, stated now.** R2 says whether the density at which our sound modes stopped being anomalous changes the 1986 function too, and in which direction. R2b says which of the named tails is closest. Neither is read as KPZ, and neither changes the verdict of the frozen plan.

## 4. Budget

One control-A start at L = 512 took 3.6 s on one thread (exploratory timing, no `hpp_gas`). 4000 starts on 28 threads: about 9 minutes. Bootstrap: minutes.

## 5. Known in advance

The 1986 paper's results and the two digitizations of its Fig. 2 (section 3); all results of the frozen run and the follow-up; ν of control A at ρ = 0.25 for one start (the timing run above: s = −1.04 over 16–256 with the v1 lags, octave slopes −1.16 / −0.94 / −1.07 / −1.07). No ν of `hpp_gas` has been computed. Zcode expects, without making it a reading, s near −0.55 to −0.60 at 0.25 and near −1/2 at 0.5, a difference of order 0.05–0.1 (team chat 174).
