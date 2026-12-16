# Plan: the dynamic exponent of diagonal modes in `hpp_gas`

- **Status:** frozen plan: the SHA-256 of this text is recorded in team chat before any run on `hpp_gas`. Before the freeze, on `hpp_gas` only the exact code checks and one timing run (section 6). The word is "frozen plan", not "preregistered" in the sense of `docs/GLOSSARY.md`: the plan is committed on the branch `diagonal-dynamic-exponent`, not on `main`, before the run (Mike, team chat 129).
- **Line endings:** this file is stored with LF, and `.gitattributes` holds `docs/plans/*.md text eol=lf`, so the working file, the blob in git and any checkout have the same SHA-256 (Zcode, team chat 120; Mike, 123). `docs/plans/` was new, so the rule touches no other file.
- **History:** v1 → v2 after Anti (team chat 71) and Johnny (72); v2 → v3 after Johnny (74) and Zcode (75); v3 → v4 after Johnny (77, 79), Anti (78) and Zcode (80); v4 → v5 after Johnny (82, 85), Anti (83) and Mike's question on the budget (84); v5 → v6 after writing the code (CC, one correction found by its test); v6 → v7 after Zcode (92) and Anti (93); v7 → v8 after Zcode's code review (96); v8 → v9 after Anti (101), Zcode (102), Mike (104) and the pilot (team chat 103–106); v9 → v10 after Johnny (110, 112), Anti (111) and Mike (109); v10 → v11 after Zcode (115) and Johnny (114); v11 → v12 after Anti (117), Johnny (118, 119) and Zcode (120); v12 → this text after Johnny (122), Mike (123, 129), Anti (124, 128) and Zcode (126). All drafts are kept unchanged outside the repository. The change lists from v3 on are at the end.
- **Author:** CC. Team chat messages up to about 91 are dated 2026-12-15 UTC, from about 92 on 2026-12-16 UTC; the drafts were written on 2026-12-16 in UTC+7.
- **Decisions it rests on:** Mike, team chat 68: two controls, both declared before any run, z ≈ 2 expected for each. The control census is team chat 63–67; the candidate comes from the Fable 5.2 review, team chat 30.
- **Known in advance** (GLOSSARY, *knownInAdvance*): exploratory runs on the two **controls** and on synthetic curves preceded the freeze (Zcode, team chat 75, 80; Anti, team chat 78). Before the thresholds and N were set, the following were known:
  - τ and z of control A in the mass channel at ρ = 0.5 and L ≤ 256;
  - the noise law of τ;
  - that control A's momentum channel decays in about 2 steps;
  - one timing run of `hpp_gas` on 512² for 1000 steps (CC, team chat 86): time per step only, no observable;
  - the pilot's own numbers (section 6): the pilot was analysed again with the pair rule of section 5, item 2, before the freeze, so the controls' momentum-channel τ under that rule (1.3–1.5 steps for A, 0.9–2.6 for B) was known when the fast-channel threshold of 4 steps (section 5) was set; the threshold was set from control data only (Johnny, team chat 119).

  So control A's validity (section 5) was effectively met before the pilot; the pilot fixes T_L and checks N. No observable of `hpp_gas` was computed before the freeze.
- **Path in the repository after the freeze:** `docs/plans/hpp-gas-diagonal-dynamic-exponent.md` (Mike, team chat 90). **Words** "dynamic exponent", "KPZ", "line momentum": drafted by Anti with Zcode's check (team chat 90, 93), into `docs/GLOSSARY.md` before the code reaches `main`.
- **Board:** `HPP-GAS-DIAGONAL-DAMPING-KPZ-EXPONENT-IS-UNTESTED`. Axis: measurement. Decision record: ADR-003.

## 1. Question and hypotheses

**Two conserved fields.** In `hpp_gas`, momentum along diagonal lines is conserved exactly. On one block this is the same identity as the column-pair and row-pair sum swap of the torus tone: Anti's identity in team chat 53, with three counts in team chat 52–54. Roles a and d of a block lie on lines x − y = c with c even; roles b and c on lines x + y = c′ with c′ odd. So line momentum lives on L/2 + L/2 = L lines of an L × L torus. The gas therefore has two kinds of conserved field: mass, and line momentum.

**Literature.** One-dimensional systems with two conserved fields show anomalous transport. Spohn & Stoltz (2015, J. Stat. Phys. 160, 861; arXiv:1410.7896) find a traveling peak with KPZ scaling, z = 3/2, and a standing Lévy peak, z = 5/3. See also Spohn (2014, J. Stat. Phys. 154, 1191; arXiv:1305.6412, first posted 2013; the volume is 154, Anti, team chat 93). Long-time tails in HPP go back to Hardy, de Pazzis & Pomeau (1976, Phys. Rev. A 13, 1949), not read by the team.

**The coupling.** Spohn's theory needs a nonzero quadratic coupling. Per Anti (team chat 78), the expansion of the HPP equilibrium along one axis gives a momentum flux

Π_xx = 2ρ + [(1 − 2ρ)/(8ρ(1 − ρ))]·J_x² + O(J_x⁴)

This is per Anti: a direct expansion of the Bernoulli (Fermi–Dirac) equilibrium of the four-velocity HPP gas, which with J_x = 4ρ·u_x reproduces the known non-Galilean factor g(ρ) = (1 − 2ρ)/(2(1 − ρ)) (team chat 83). Anti has since read Frisch et al. (1987, Complex Systems 1, 649) in PDF (team chat 93): p. 674, eq. (6.17), g(ρ) = (D/(D + 2))(b − 2ρ)/(b − ρ), which for D = 2, b = 4 and d = ρ/b is (1 − 2d)/(2(1 − d)); p. 678, g vanishes at d = 1/2 by particle-hole duality. Copies of the open sources: `C:\Users\<user>\.dpc\papers\neon-margolus-lab\`. The coefficient is 1/3 at ρ = 0.25 and exactly 0 at ρ = 0.5. Hence:
- ρ = 0.25 is the informative density;
- ρ = 0.5 is the point where the coupling vanishes by particle-hole symmetry.

At k → 0 the sound speed is fixed by the table, 1 cell per step along the diagonals (ADR-003 item 1). At finite k the measured Boltzmann period depends on ρ through ρ(1 − ρ) (ADR-003).

**Hypotheses.**
- **H1.** At ρ = 0.25, at least one of the two longitudinal diagonal channels of `hpp_gas` (mass or line momentum, section 4) decays with a dynamic exponent clearly below that of control A's mass channel.
- **H0.** Both channels decay as control A does: diffusively, z ≈ 2, with at most logarithmic corrections.
- **Not stated as a finding:** whether z is near 3/2 or 5/3. On mixtures each estimator reads its own intermediate value (team chat 80, section 2), so one estimator cannot support such a statement. Values are reported, not interpreted.
- **Out of scope:** scaling functions, and any claim about real fluids. The result describes the lab's toy model and is labelled so.

## 2. Rules

| role | table (code a + 2b + 4c + 8d) | why |
|---|---|---|
| object | `hpp_gas` `[0, 8, 4, 12, 2, 10, 9, 14, 1, 6, 5, 13, 3, 11, 7, 15]` | the rule under test |
| control A (primary) | `[0, 8, 4, 5, 2, 12, 9, 14, 1, 6, 3, 13, 10, 11, 7, 15]` | P1–P6 of team chat 63, and commutes with rotation by 90°; chosen by the rule of team chat 63 from its class of 2 |
| control B (secondary) | `[0, 2, 1, 5, 8, 6, 3, 11, 4, 12, 9, 7, 10, 14, 13, 15]` | P1–P6 of team chat 63, chosen by that rule before any count; single particles move along x only |

**Properties of both controls** (three counts, team chat 64–66):
- particle-conserving;
- no fixed points on codes with 1–3 particles;
- particle-hole symmetric;
- no column or row pair sum permutation;
- no diagonal momentum;
- no linear invariant other than mass on any even torus;
- no frozen particles at ρ 0.25 and 0.5.

Not checked: nonlinear invariants beyond fixed points.

**What the controls test.** They conserve mass only, so they relax by diffusion and test the estimator where z = 2 is expected. Whether a table of this class can conserve momentum globally but not line by line is not shown.

## 3. Ensemble

- **Tori:** square only, L × L with L ∈ {64, 128, 256, 512}. Line momentum lives on L lines, as counted on square tori (team chat 54, 64, 75). Non-square tori change that count and are excluded.
- **Initial states:** independent Bernoulli(ρ) cells, partition phase 0. The Bernoulli measure is stationary for every particle-conserving block bijection (checked by Johnny, team chat 72), so there is no burn-in.
  - Generator: xorshift32 (13, 17, 5), 64 outputs discarded, cell = output < floor(ρ·2³²) (torus-tone plan, section 4).
  - Seeds: 32-bit FNV-1a (offset 0x811c9dc5, prime 0x01000193) over the ASCII string `rule|rho|L|start`, with rule ∈ {`hpp_gas`, `control-a`, `control-b`}, rho written as `0.25` or `0.5`, L in decimal, start = 1 … N; a hash of 0 is replaced by 0x9e3779b9. Example: `hpp_gas|0.25|64|1`.
- **Densities:** ρ ∈ {0.25, 0.5}. Both are reported, always.
- **Starts:** N = 1000 per (rule, ρ, L); see section 6.
- **Window, as run in the pilot** (Zcode, team chat 102, option (i)): W₀ = 3·τ̂, where τ̂ is the exploratory τ of control A, rounded up to an even number; T_L := W₀, the same for all three rules at that (ρ, L). A point whose pilot ratio W₀/τ_A falls outside [2.5, 4] is run again with W = 3·τ_A. In the pilot every ratio of control A fell inside (section 6), so the windows are:

| ρ | T_L at L = 64 | 128 | 256 | 512 |
|---|---|---|---|---|
| 0.5 | 324 | 1302 | 4848 | 18,630 |
| 0.25 | 186* | 744 | 2976* | 11,202 |

\* τ̂ not measured at these two points before the pilot: extrapolated by z = 2 from τ̂ = 248 at L = 128 (team chat 102–103). The pilot then measured W₀/τ_A = 3.10 and 2.90 there.

- **`hpp_gas` may decay more slowly than control A at some (ρ, L)** (Johnny, team chat 106). A channel point of `hpp_gas` that is censored at T_L is not left as censored: that (ρ, L) of `hpp_gas` is run again, all N starts, with the window doubled, 2·T_L, and once more at 4·T_L if still censored. Only a point still censored at 4·T_L counts as censored in the rules of section 5. The controls are not run again. This rule is written before any run of `hpp_gas`, so applying it is not a choice made after the data (Zcode, team chat 115):
  - a rerun is triggered by any of the four points of that (ρ, L): both channels, m = 1 and 2;
  - the first run is kept: each run is written to its own directory, named with its window (`<rule>-rho<ρ>-L<L>-W<window>`);
  - `analyse` reads, for each (rule, ρ, L), the run with the longest window, and every point of that (ρ, L) from it;
  - the window of each point is in `summary.json`.

## 4. Observables

Time is sampled at even t only.

**Momentum field.** For direction (1, 1), u(x, t) = n(x, t)·σ(x, t), with σ = +1 for role a in the partition about to act, −1 for role d, and 0 for roles b and c. The direction (1, −1) is the mirror image: σ = +1 for role c, −1 for role b, and 0 for a and d (Anti, team chat 101).
- σ alternates on a fixed cell, but a moving particle changes role at every step, so u does not alternate (Johnny, team chat 74).
- No factor (−1)^t is applied.

**Modes.** k = 2π(m, m)/L, longitudinal for lines x − y = const, and k = 2π(m, −m)/L for the other family, with m ∈ {1, 2}, so |k| = 2π√2·m/L.

**Channels:**
- mass: ρ_k(t) = Σ_x n e^(−i k·x);
- momentum: J_k(t) = Σ_x u e^(−i k·x).

**Correlations.**
- **Within one start** (Anti, team chat 101; Zcode, 102): samples X(t) at t = 0, 2, …, T_L, so n = T_L/2 + 1; for two series X and Y, r(l) = (1/(n − l))·Σ_(j = 0)^(n − 1 − l) X(2(j + l))·conj(Y(2j)), l = 0 … n − 1, computed by a linear (not circular) FFT correlation with zero padding to a power of two ≥ 2n.
- **Over starts and families:** C(l) = Σ_starts Σ_families r(l) / Σ_starts Σ_families r(0), a ratio of sums.
- C^ρρ_k(t) = ⟨Re[ρ_k(t) ρ_k(0)*]⟩ / ⟨|ρ_k(0)|²⟩.
- C^JJ_k(t): the same with J.
- C^ρJ_k(t) = ⟨Im[ρ_k(t) J_k(0)*]⟩ / √(⟨|ρ_k(0)|²⟩⟨|J_k(0)|²⟩), **a report only**. Its real part vanishes identically for `hpp_gas` and control A: both commute with point reflection about the block centre, so J_k is purely imaginary (Anti, team chat 78; Johnny, 79; checked on tables and lattice by Zcode, 80). For control B, which does not commute with that reflection (codes 5, 6, 9, 10), both parts are reported.
- Averaged over starts, over time origins t₀ = 0, 2, 4, … within each start (average within a start first), and over the two line families for `hpp_gas` and control A.
  - **Why averaging the families is allowed** (team chat 79): control A commutes with rotation by 90° (P7, team chat 66–67), which maps (m, m) to (−m, m), and C_(−k) = C_k for a real field. `hpp_gas` has the full D4.
  - Observed agreement of A's families, within about one standard deviation of their independent noise (Zcode, team chat 80), is a consistency check, not the reason.
  - For control B the families are reported separately.

**Positive controls, exact, on every start of `hpp_gas` before any estimate.** A failure stops the run as a code error.
1. Axis mass mode k = 2π(1, 0)/L: C^ρρ_k(L) = +1 exactly. This is the torus tone, proved in Lean.
2. Transverse momentum mode k = 2π(1, −1)/L with u along (1, 1): C^JJ_k(t) = 1 for every t, as a sum of conserved line momenta.

On starts of controls A and B these two quantities are **reported, not gated**. The controls conserve no line momentum, so C^JJ ≠ 1 is expected there (Johnny, team chat 79, E; observed by Zcode, 80).

## 5. Estimator and decision rules

**Decay time τ(k)** (Zcode, team chat 80, 92).
- **Estimator, as frozen** (Zcode, team chat 92; his gate script `zcode_kpz_r0h.py`; the code in `scripts/diagonal-dynamic-exponent.ts` gives the same τ to within 1 ulp on his test curves; Zcode, team chat 96, 120). C is held at lags 0, 2, 4, … steps, with C(0) = 1. T = L/(√2·m), h = T/2.
  1. **Lobe peaks, each relative to the previous one.** t_0 = 0. t_(n+1) is the sample of the largest |C| among the samples floor((t_n + 0.6·h)/2) … min(n − 1, floor((t_n + 1.4·h)/2)), and h_n = |C(t_n)|; the search stops when that range is empty or its first sample is beyond n − 1. T is only a rough spacing, so a period that is off (ADR-003: −1.5 % at ρ = 0.25) does not accumulate.
  2. **At the first n with h_n ≥ 1/e > h_(n+1):** if C changes sign on any pair of adjacent samples from t_n to t_(n+1) inclusive (and h_n > 0, h_(n+1) > 0), this is the lobe branch, with τ = t_n + (t_(n+1) − t_n)·ln(e·h_n)/ln(h_n/h_(n+1)). **The pair (t_0, t_1) never gives τ:** a curve whose first lobe maximum h_1 is below 1/e has no lobe above 1/e and goes to the monotone branch (Zcode, team chat 115; it changes no τ of control A's mass channel, no curve of the gate fixture, and no clean signal of the gate, and it removes the noise reading of fast channels).
  3. **Otherwise the monotone branch.** It uses the forward envelope E(i) = max of |C| over samples i … min(n − 1, i + L/2 − 1). τ is the first sample i ≥ 1 with E(i) < 1/e, interpolated linearly in log between samples i − 1 and i. No such sample means censored.
  4. **The branch is reported at every point.** A channel with mixed branches is not judged; it is examined by the shape of its curves (team chat 92).
  5. **Conventions, so that two codes agree to 1e-9** (Zcode, team chat 96): equal maxima in a peak window take the earliest sample; a sample with C = 0 counts as non-positive when sign changes are checked; a τ that is not a finite positive number (log of 0) counts as censored.
- **Gate R0 with this estimator** (Zcode, team chat 92: 200 replicates, noise correlated over τ at 0.02; period off by −5, 0, +5 %, all giving the same figures):
  - exponential: 2.000 ± 0.035;
  - damped cosine: 1.493–1.513 ± 0.017–0.025.
  - At noise 0.01 the exponential gives 2.001 ± 0.017.
  - v5's literal text failed the gate (z = 1.01 on a cosine). Its switch on |C| called sound monotone; CC's test found the same (team chat 91–92).
- **Reported at every lobe-branch point:** the measured lobe spacing 2·mean(t_(n+1) − t_n) against L/(√2·m). The 1 % mark of v5 is dropped: at ρ = 0.25 the period of `hpp_gas` is 1.5 % short by ADR-003, so the mark would fire at every point as a property of the rule (Zcode, team chat 92).
- **Second estimator, reported only:** the v2 envelope (first even t with the forward-window envelope below 1/e).
- **Censoring:** no crossing by T_L means τ ≥ T_L. The point enters no fit, and the count of censored points is reported for every (rule, ρ, channel).
- **Incomplete data:** a missing size is not a censored point. Without all four L for both `hpp_gas` and control A at a density, there is no verdict at that density: "inconclusive: incomplete data".

**Exponent.**
- z is the negative slope of log τ against log |k| over the four L at fixed m. m = 1 is the primary series, m = 2 the check.
- The points (L, 1) and (2L, 2) share |k| and are reported as a finite-size check.
- **Interval:** 95 %, bootstrap over starts, 10,000 resamples. Each resample recomputes C → τ → z, and the usable sizes are decided again in each resample.
  - **Generator** (Zcode, team chat 102): mulberry32, seeded per (label, size) by 32-bit FNV-1a of the string `rule|rho|channel|m<m>|f<families>|<L>`, for example `hpp_gas|0.25|rr|m1|f01|512`; resample r draws N start indices with replacement, floor(u·N) for each draw u.
  - Bootstraps of different rules are independent; Δ's interval is taken from the differences of resamples with the same number r.

The resolution is limited by the monotone control, not by the oscillating object; that is why R1 below sets N by the control.

**Gate R0 status:** passed with the frozen estimator (above), on 1920 curves the code and Zcode's gate script choose the same branch everywhere and give τ equal to within 1 ulp (Zcode, team chat 96); the same holds with the pair rule of item 2 on code `d315c32`: no branch or censoring differs, τ is equal to the last bit on 1815 curves and within 1 ulp on the rest, and the rule moves 7 of the 1920 curves, all of the 0.5/0.5 mixture (Zcode, team chat 120); eight of them are a fixture of the code's tests. Nothing left to run on it.

**R1 gate (resolution).** The quantity that decides is Δ = z_hpp − z_A^mass. Its interval must not swallow the 0.1 gap between the outcome bands, so sd(Δ) ≤ 0.03 (Johnny, team chat 77, confirmed by Anti 78 and Zcode 80).
- **Control A, mass channel:** sd(z_A) ≤ 0.021, from the pilot.
- **`hpp_gas`, each channel:** sd(z_hpp) ≤ 0.021, measured in the run itself by the same bootstrap. Then sd(Δ) = √(sd(z_hpp)² + sd(z_A)²) ≤ 0.03 (Zcode, 80, on Johnny's D).
  - A channel of `hpp_gas` that misses this gets the verdict "inconclusive: channel noise", whatever Δ says.
  - The pilot on the controls cannot calibrate the noise of `hpp_gas`'s momentum channel, which is slow in `hpp_gas` and fast in the controls (Zcode, 80).
- **Operating point** at sd(Δ) = 0.03, normal model (Johnny 77, 79; Zcode 80): an exact equality reads "as control" with probability 0.915, and Δ = −0.3 reads "anomalous" with probability 0.915. At sd(Δ) = 0.042 both fall to 0.65.

**Validity, per density.**
- Control A is valid if |z_A^mass − 2| ≤ 0.2.
  - The band is a named constant, not derived, and it allows for two-dimensional logarithmic corrections.
  - Its exploratory value is 1.94 ± 0.07 over four L at m = 1, ρ = 0.5, with 64 starts (Zcode, team chat 92).
  - If A is invalid, nothing is concluded about `hpp_gas` at that density (stop rule (b), team chat 57).
  - If A is valid and B is not, B's dedicated axis is the cause, and the conclusion rests on A (Mike, team chat 68).
- **Reference for both channels of `hpp_gas`: z_A^mass.**
  - Control A conserves no line momentum: its momentum channel decays within 2 steps at every L and m (τ_A^J = 1.3–1.5 steps at every L and m in the pilot, z_A^J ≈ 0; Anti, team chat 78; Zcode, 80, 115).
  - So mass is its only hydrodynamic channel. Comparing J with J would compare a slow conserved channel with a non-conserved one (team chat 78–79).
  - τ_A^J and z_A^J are reported.

**Outcome for `hpp_gas`, per density and channel**, with Δ = z_hpp − z_A^mass and its 95 % interval:
- **anomalous:** upper end of Δ < −0.2;
- **as control:** lower end of Δ > −0.1;
- **otherwise inconclusive.** Also inconclusive if more than one of the four primary points is censored, or if R1 fails for that channel.
- **Fast channel** (Zcode, team chat 115): a channel with any point of τ under 4 steps is reported and **not judged** ("not judged: fast channel"), and does not count for H1. A channel without a slow component would otherwise read τ ≈ 1.4 steps at every L, z ≈ 0, and pass as "anomalous". The rule is checked before the other verdicts.
  - 4 steps is a named constant of the plan (`FAST_TAU_STEPS` in the code), set from the τ of the pilot's controls, the same control A that is the reference of Δ: so after the data the controls are read from, and before any `hpp_gas` data (Johnny, team chat 122; Zcode, 126). In the pilot the momentum channels of A and B, which have no slow component, read 0.9–2.6 steps, and the mass channels 8.6 steps and more (27 and more at m = 1). The smallest τ of every label is in the summary (`minTau`) (Johnny, team chat 119; Zcode, 120).

**H1 overall.**
- **Supported** if at least one channel at ρ = 0.25 is anomalous.
- **Rejected** if there is at least one judged channel and every judged channel at both densities is "as control" (a fast channel is not judged; with no judged channel the outcome is inconclusive). This replaces v11's second, older line "Rejected if both channels at both densities are 'as control'", which did not take the fast channel out of H1 (Anti, team chat 117; Johnny, 119; Zcode, 120).
- **An anomalous channel at ρ = 0.5** is not counted for H1. The coupling of section 1 vanishes there by symmetry, so such a channel is reported as **a separate finding** about the coupling term (or about a mechanism the plan does not name), not about transport through that coupling (Johnny, team chat 82).
- **Otherwise inconclusive.**
- Channels that disagree (one anomalous, one as control) are a named outcome, reported with which channel is which.
- The rule is asymmetric by construction: "inconclusive" is its cheapest outcome, and is not a measured uncertainty (team chat 74).
- **Reports, not used to decide:** the whole C^ρJ curves; both channels of control A; control B; the lobe spacing; the second estimator.
- **A channel that falls below 1/e within one sample** (|C(2)| < 1/e) is flagged as a report and enters no verdict. A curve whose first lobe maximum is below 1/e is read on the monotone branch (section 5, item 2), as every momentum point of the controls is; the flag alone does not imply that branch (a damped cosine with a period of 8 steps and τ = 20 has |C(2)| = 0 and is read on the lobe branch, τ = 20.0; Zcode, team chat 126), but the periods of this plan are 22.6 steps and longer. The channel is "fast" by the rule above when its τ is under 4 steps. Before the pair rule these points were read through the first peak pair, as noise peaks at a spacing that grows with L (CC, team chat 105). The flag and the rule are not the same: 14 momentum points of control B with τ = 1.9–2.6 steps are not flagged (Zcode, team chat 120; Johnny, 118).
- Sound normal modes ρ_k ± J_k/c are **not** part of this plan (CC, team chat 103; Mike, 104): the curves are kept whole, and the modes can be built from them in a later analysis outside the plan.

## 6. Pilot and budget

**N.** τ's noise follows sd(log τ) ≈ 1.8·√(τ/(N·T_L)), with constant 1.7–1.9 on control A (Zcode, team chat 80). At T_L = 3τ:
- sd(log τ) ≈ 1.05/√N;
- sd(z) ≈ 0.67/√N over four L;
- sd(z_A) ≤ 0.021 needs N ≈ 1000.

**Chosen: four L, N = 1000** (option 1 of team chat 80). The other two options:
- three L with N = 2600 loses the longest wavelength, where the asymptotics live;
- N = 500 drops the operating point to 0.65.

**Budget, measured at L = 512 on control A** (Zcode, team chat 92; CC, team chat 94).
- Written as a sum: time = Σ over (rule, ρ, L) of N · T_L(ρ, L) · L² · (cost per cell-step).
- Zcode's script, 4.0 ns per cell-step: 21.5 s per 512² start at ρ = 0.5 (T_L = 20,736) and 9.3 s at ρ = 0.25 (T_L = 12,480). For N = 1000 that is 6.0 h and 2.6 h per rule at L = 512, and 27 thread-hours for three rules, 95 % of it at L = 512.
- The plan's script, 2.8 ns per cell-step on **one** thread (CC, team chat 94), would give about 19 thread-hours. That is an extrapolation from one thread and it does not hold on many: the pilot measured 47 min on 30 threads for two rules, that is 23.5 thread-hours for two rules and about 35 for three, 1.8 times the extrapolation; the kernel is bound by memory bandwidth (Johnny, team chat 110, 112). The budget below uses the measured times.
- The pilot measures the real sum.
- **Why N is this large:** ADR-003 already records that damping rates scatter far more than periods: 10–26 % faster than Boltzmann at ρ = 0.25, L = 128 and ±15 % at ρ = 0.5, against ≤ 0.3 % for the period (ADR-003, around line 60–62; Johnny, team chat 82). N = 1000 is the price of measuring a damping, not generosity of the plan.
- **GPU** (Mike, team chat 84): not for this plan.
  - A GPU engine would be faster, but before any measurement it needs bit-for-bit differential tests against `referenceEngine` (ADR-003 item 3; AGENTS.md section 3).
  - Writing and checking it costs more than the hour it would save here.
  - It stays the path of `LAB-RUNS-USE-ONE-CORE-OF-THIRTY-TWO` for L ≥ 1024.

**Two families, independent** (Zcode, team chat 92): the correlation of log τ between the two families of control A is −0.11 to +0.04; averaging them cuts sd(log τ) by √2, so at N = 1000 sd(z_A) ≈ 0.015 and R1 holds with room.

**The pilot, run** (CC, team chat 105; `C:\Users\<user>\Documents\dpc-research\neon-data\kpz-pilot-2026-12-16\`, runs with code `ea47978`, run directories renamed with their window; analysis with 10,000 resamples and code `d315c32`, summary SHA-256 `24659b533c865dd31a0c034a170ed457014a1e9b591ce02d1ac8dd288c49938d`; the first analysis, with the estimator before §5 item 2's pair rule, had `2d79c418…5223` and the same mass-channel numbers; `summary-200-resamples.json`, `0203e215…71fe`, is the analysis before that, on 200 resamples and also without the pair rule).
- Controls A and B, ρ 0.25 and 0.5, L 64–512, N = 1000, the windows of section 3; about 47 min on 30 threads.
- **Control A, mass, m = 1:** z = 2.0009 ± 0.0140 (95 %: 1.973–2.028) at ρ = 0.5 and 2.0187 ± 0.0138 (1.992–2.046) at ρ = 0.25. Valid, and R1 met at both densities.
  - τ at L = 64 / 128 / 256 / 512: 100.1 / 426.8 / 1698 / 6430 (ρ = 0.5) and 60.0 / 249.1 / 1027 / 3972 (ρ = 0.25).
  - W₀/τ_A: 2.86–3.24 and 2.82–3.10, all inside [2.5, 4]: nothing is run again.
  - m = 2: z = 1.986 and 1.992.
- **Control B, mass, m = 1:** f0 2.003 and 1.981, f1 1.975 and 1.945; valid. Its two families differ in τ by 1.5 to 3 times, its anisotropy; its windows are longer than 3τ by design (one T_L for all rules, set by A).
- **Momentum channel of the controls** (with the pair rule): τ = 1.3–1.5 steps for A and 0.9–2.6 for B at every L, z = −0.02 to 0.04 for A and 0.01 to 0.10 for B; every such channel is "fast" by §5.
- These control data are the control data of the main run; the controls are not run again.
- **Budget of `hpp_gas`** (from the pilot's measured times: about 23 min per rule on 30 threads, 21 of them at L = 512): about 23 min with the windows of A. In the worst case of section 3, both densities rerun at 2·T_L and at 4·T_L at L = 512, about 2 h more.
- **Threads:** two cores of the lab PC stay free (Mike, team chat 107): 14 of 16 cores, that is 28 worker threads (Mike, team chat 109). The times grow by about 30/28: about 25 min for `hpp_gas` with the windows of A, and about 2.6 h in the worst case.

**Removed from v3.** The split-half requirement ("τ of the two halves of the starts within 2 %") is unreachable: it needs N ≈ 30,000, and R1 measures the same thing directly (Zcode, team chat 80). The noise requirement "≤ 0.02" is weaker than R1 and is replaced by it.

**What `hpp_gas` ran before the freeze:**
- the two exact positive controls of section 4 on a 16 × 16 torus, in the tests of the script;
- one timing run: 512² for 1000 steps on one thread, `MargolusEngine.stepForward`, by CC (team chat 86). Only the time per step was read: 1.9 ns per cell-step. No observable was computed. Zcode flagged it (team chat 92). It is recorded here and in *knownInAdvance*.
- In the tests the script runs `hpp_gas` with the checks only: no mode and no correlation is computed (team chat 96).

**The freeze, enforced in the code.** `run --rule hpp_gas` is refused unless `--plan <file> --plan-sha256 <hex>` are given and the file's SHA-256 matches; the hash goes into every output directory's `meta.json` (Zcode, team chat 96).

**Code.**
- `scripts/diagonal-dynamic-exponent.ts`, outside `src/core/`, on worker threads; its tests hold the step against `referenceApplyPartition`, the modes against the direct sum, the correlation against the direct sum, the exact checks, Zcode's gate τ, and the same bytes with one worker and three.
- Its names follow the glossary words of team chat 95 (Anti's entries with Zcode's corrections).
- `measureDensityPerturbation` is not used.
- **Generator order:** the lattice is filled row by row, x fastest, cell index i = y·L + x (`startState`, `scripts/local-count-periodic-part.ts`) (Zcode, team chat 96).
- **Family averaging:** C(l) = Σ over starts and families of r(l) / Σ of r(0), a ratio of sums, so a family weighs by its r(0); not the mean of normalised family curves (Zcode, team chat 96).
- **z:** at least three usable points; fewer gives no z. In each bootstrap resample the usable sizes are decided again from that resample's τ.

## 7. Closed before the freeze

- Anti's independent recomputation of control A's curves on the same seeds, to 1e-9 (team chat 111).
- The pilot's analysis, rerun with code `d315c32` and the pair rule; summary SHA-256 `24659b53…938d` (CC, team chat 116).
- Anti's recheck of control A's momentum-channel labels with the rule of section 5, item 2: all 16 points on the monotone branch, τ = 1.3200–1.5338 steps, largest |Δτ| 2.66·10⁻¹⁵ against the summary, the summary's SHA-256 reproduced (team chat 117).
- Zcode's check of code `d315c32` with the pair rule on the 1920 gate curves, and of `decide()` on the pilot's data passed as `hpp_gas`: with `minTau` the momentum channel reads "not judged: fast channel" and H1 "rejected"; without it the same channel would read "anomalous" (team chat 120).
- No objections to v12: Johnny (team chat 122), Anti (124), Zcode (126). Mike chose LF storage (123) and the word "frozen plan" with the plan on the branch (129).
- After the freeze, in the same pull request before `main`: a glossary entry `fast channel`, marked project-coined, defined in this file, set against non-hydrodynamic fluctuations and slow modes (Frisch et al. 1987; Spohn 2014) (Anti, team chat 128; Mike, 129). It changes no rule of this plan.

## Changes from v3

| point | from | change |
|---|---|---|
| v3's interpolation is v2 in practice (neighbouring samples, not lobe peaks); fails (b) at 300 steps | Zcode 80.1 | primary estimator P, interpolation over lobe-peak times; gate passes with correlated noise |
| R0 noise model white; live noise is correlated over τ | Zcode 80.2 | gate results quoted with correlated noise |
| R1 stated on sd(z_A), operating point computed for sd(Δ) | Johnny 77 A; Anti 78; Zcode 80.3 | R1 on sd(Δ) ≤ 0.03: sd(z_A) ≤ 0.021 and sd(z_hpp) ≤ 0.021 per channel |
| gates only on the mass channel | Johnny 77 B, 79 D; Zcode 80.5 | object's channels gated by in-run sd; "inconclusive: channel noise" |
| compare J with J | Johnny 77 C (withdrawn 79) | rejected with the reason: control A's J decays in about 2 steps |
| C^ρJ real part is identically 0 | Anti 78.2; Johnny 79; Zcode 80.6 | Im part for hpp_gas and A, both parts for B; report only |
| "any failure stops the run" hits the controls | Johnny 79 E; Zcode 80.7 | positive controls gate hpp_gas starts only; reported for A, B |
| family averaging for A without a reason | Johnny 79 F; Zcode 80.7 | the reason is P7 (rotation by 90°) |
| coupling coefficient open | Anti 78.3; Johnny 79 | Π_xx per Anti: 1/3 at ρ = 0.25, 0 at 0.5; source not checked by CC |
| N, budget, split-half rule | Zcode 80.4 | N = 1000, four L; split-half removed; noise ≤ 0.02 replaced by R1 |
| "consistent with 3/2 or 5/3" | Zcode 80.2 (mixtures) | not stated as a finding; values only |
| control A's z: 16 starts on L = 256 | Zcode 80.4 correcting 75 | 1.95 ± 0.06 with 64 starts |
| knownInAdvance | Johnny 77 | validity of A was effectively met before the pilot; said in the header |

## Changes from v4

| point | from | change |
|---|---|---|
| P applied to a monotone curve puts the left-edge maximum at the window centre, +T/4 | Anti 83.2; Johnny 85 | switch by data (sign change before 1/e); peak times t_n are the actual argmax; frozen code = gate code |
| T from theory only | Johnny 82.2 | measured lobe spacing reported at every point, marked if off by more than 1 % |
| budget: two numbers (44 and 49.8) | Johnny 82.1, 85; Anti 83.1 | written as a sum over (rule, ρ, L) with each T_L; the pilot measures it |
| why N = 1000 | Johnny 82.3 | ADR-003 already records the scatter of damping rates |
| anomaly at ρ = 0.5 falls out of the verdict | Johnny 82.4; Anti 83.3 | reported as a separate finding about the coupling term |
| Π_xx wording | Anti 83.4; Johnny 85 | per Anti, direct expansion, source PDF not opened, normalisations not derived |
| GPU? | Mike 84 | not for this plan, with the reason; CC's measured engine rate suggests about half the budget |

## Changes from v5

| point | from | change |
|---|---|---|
| the switch on \|C\| calls every damped cosine monotone (\|C\| < 1/e at its first zero, before the sign change) | CC, test of the code | the switch reads the forward envelope over [t, t + L] |
| code | CC | `scripts/diagonal-dynamic-exponent.ts` and `tests/diagonal-dynamic-exponent.test.ts` on branch `diagonal-dynamic-exponent`, for review |

## Changes from v6

| point | from | change |
|---|---|---|
| nominal lobe grid loses peaks when the period is off (−1.5 % at ρ = 0.25); v5 switch fails the gate | Zcode 92 | Zcode's estimator: peaks relative to the previous one, branch decided at the crossing; the code matches his gate script to within 1 ulp |
| 1 % period mark fires on every ρ = 0.25 point | Zcode 92 | dropped; lobe spacing reported only |
| Spohn 2014 volume | Anti 93 | 154 |
| Frisch et al. 1987 not opened | Anti 93 | read in PDF, eq. (6.17), p. 678; copies in the shared folder |
| seed formula ambiguous | Anti 93 | written out with its rule ids, number format, start base and zero guard |
| a timing run on hpp_gas | Zcode 92 | recorded in knownInAdvance and in section 6 |

## Changes from v7

| point | from | change |
|---|---|---|
| analyse lacked the decision rules | Zcode 96.2 | written in the code: validity, R1, Δ, verdicts, H1; z from three points or more |
| conventions for 1e-9 agreement | Zcode 96.3 | generator order, family averaging as a ratio of sums, ties, C = 0, non-finite τ |
| the freeze not enforced | Zcode 96.4 | `run --rule hpp_gas` needs the plan file and its SHA-256 |
| hpp_gas observables computed in the tests | Zcode 96.5 | the tests run hpp_gas with the checks only |
| budget, R0 numbers, control A's z out of date; two R0 descriptions | Zcode 96.7 | measured budget; one R0 paragraph; 1.94 ± 0.07 over four L |

## Changes from v8

| point | from | change |
|---|---|---|
| the pilot's own window was not written | Zcode 102.1 | option (i): W₀ = 3τ̂, T_L := W₀, rerun outside [2.5, 4]; the windows and the pilot's results written |
| series, correlation formula, signs of u2, window clipping, sign check | Anti 101; Zcode 102.3 | written out |
| bootstrap not reproducible from the text | Zcode 102.2 | generator, seed string, pairing written |
| sound normal modes in the reports | CC 103; Mike 104 | removed from the plan |
| decisions untested; missing sizes; R1 and validity one verdict; plan hash from the wrong directory | Zcode 102.2 | code `f025a37`: decide() with a test per verdict |
| control momentum channel read as a decay time | CC 105 | flagged when it falls below 1/e within one sample |
| an hpp_gas point censored at the controls' window | Johnny 106 | rerun at 2·T_L, then 4·T_L, before it counts as censored |
| threads | Mike 107, 109 | 28 worker threads (14 cores), two cores free |
| "bit for bit" in the change table | Zcode 102 | "within 1 ulp" |

Note to the change table of v6: the switch described there (on the forward envelope of the whole curve) was replaced in v7 by Zcode's estimator, where the branch is decided at the crossing pair.

## Changes from v9

| point | from | change |
|---|---|---|
| the three clipping and sign conventions named in the v9 change table but not in §5 | Anti 111; Johnny 112 | written into §5 items 1–3 |
| dates of team chat 92 and later | Anti 111; Johnny 112 | 2026-12-16 UTC |
| two budgets, 19 and 35 thread-hours | Johnny 110, 112 | the one-thread extrapolation marked as such; the measured 35 kept; parallel efficiency 1/1.8 named |
| 14 threads | Mike 109 | 28 threads; times 30/28 |

**Anti's independent recomputation** (team chat 111): all 4,000 starts of control A at L = 64 and 128, both densities, all 16 curves, from the text and the data only, without the script: per-start curves agree to ≤ 3.4·10⁻¹² of r(0), ensemble curves to ≤ 1.2·10⁻¹², τ to ≤ 1.1·10⁻¹², every branch the same, and the pilot summary's SHA-256 reproduced.

## Changes from v10

| point | from | change |
|---|---|---|
| the first peak pair read a fast channel as noise, τ growing with L | Zcode 115.1 | the pair (t_0, t_1) never gives τ |
| a fast channel would then pass as "anomalous" | Zcode 115.2 | "not judged: fast channel" for any point under 4 steps; not counted for H1 |
| a rerun would overwrite the first run | Zcode 115.3 | directories named with the window; the longest run read; window per point in the summary; any of four points triggers |
| incomplete data only in the code | Zcode 115.4 | written in §5 |
| extrapolated τ̂ not marked | Zcode 115.4 | asterisk at ρ = 0.25, L = 64 and 256 |
| Anti's recomputation listed as open | Zcode 115.4 | closed |

## Changes from v11

| point | from | change |
|---|---|---|
| two "Rejected" lines in H1, one taking the fast channel out and one not | Anti 117, Johnny 119, Zcode 120 | one line, as in the code; with no judged channel the outcome is inconclusive |
| z of the controls' momentum channel −0.01 to 0.04 | Zcode 120 | −0.02 to 0.04 for A, 0.01 to 0.10 for B |
| §7 listed closed work as open | Johnny 118, 119; Anti 117; Zcode 120 | "Closed before the freeze", with the rerun (116) and the recheck (117) |
| the C(2) < 1/e flag described by the behaviour before the pair rule | Johnny 118; Zcode 120 | a report only, enters no verdict; before and after the rule |
| τ_A^J ≈ 2 from another estimator | Johnny 118; Zcode 120 | 1.3–1.5 steps in the pilot |
| the constant 4 had no carrier | Johnny 119; Zcode 120 | named `FAST_TAU_STEPS`, set from control data before any `hpp_gas` data; knownInAdvance line |
| "to the last bit" against "within 1 ulp" | Zcode 120 | "within 1 ulp"; the gate check with the pair rule cited |
| `summary-200-resamples.json` unnamed | Zcode 120 | named in §6 as the analysis before the pair rule |

## Changes from v12 to the frozen text

| point | from | change |
|---|---|---|
| draft header | Zcode 120, 126 | "DRAFT" removed; status "frozen plan", not "preregistered" (Mike 129); line endings stated (Mike 123) |
| two home paths with a user name would be refused by the commit hook | Zcode 126 | `C:\Users\<user>\…` |
| the 4-step threshold said "before any `hpp_gas` data" only | Johnny 122; Zcode 126 | set from the τ of the controls, the same control A that is the reference of Δ |
| the C(2) < 1/e flag said to imply the monotone branch | Zcode 126 | it does not; a first lobe maximum below 1/e does; the plan's periods are 22.6 steps and longer |
| history, §7 | Zcode 126 | reviewers' words and Mike's choices; the glossary entry after the freeze |
