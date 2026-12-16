# Exploratory follow-up: how the dynamic exponent of `hpp_gas`'s diagonal modes changes with L at ρ = 0.25

- **Status:** frozen exploratory plan. It tests no hypothesis and changes no verdict of the frozen plan `docs/plans/hpp-gas-diagonal-dynamic-exponent.md` (SHA-256 `526a653c…b187`), whose verdict stands as reported (team chat 132): H1 supported. Its SHA-256 is recorded in team chat before the run; every number it produces is labelled exploratory.
- **Decision it rests on:** Mike to CC, 2026-12-16, after the result of team chat 132: "prepare and send the follow-up" (Russian in the original), after CC's proposal in team chat 132, item 5. Johnny, team chat 133: the plan with its own hash first; his falsifier is reading E1 below.
- **Author:** CC, 2026-12-16. **History:** draft v1 (team chat 134) → this text after Anti (136) and Zcode (137), both with no objection to the run and edits before the hash. The draft is kept outside the repository.
- **Code:** `scripts/diagonal-dynamic-exponent.ts` as at commit `2d17854`, unchanged. `run` takes this file and its SHA-256 as `--plan` / `--plan-sha256`; the comparisons of section 4 are arithmetic on the files `analyse` writes (section 4 gives the formulas).

## 1. Questions

The frozen run gave, at ρ = 0.25, mass channel, m = 1 (team chat 132):

| L | 64 | 128 | 256 | 512 |
|---|---|---|---|---|
| τ of `hpp_gas` | 122.4 | 420.2 | 1426.6 | 4554.3 |
| W/τ | 1.52 | 1.77 | 2.09 | 2.46 |
| local slope to the next L | 1.78 | 1.76 | 1.68 | |

Control A at the same density reads 60.0 / 249.1 / 1027.1 / 3972.4, local slopes 2.05 / 2.04 / 1.95, W/τ 2.82–3.10 (pilot, team chat 116). So:

- **E1, the window.** The windows of `hpp_gas` were set by control A, and `hpp_gas` decays 1.1–2.2 times more slowly; W/τ grows from 1.5 at L = 64 to 2.5 at L = 512. Does z of `hpp_gas` change when every L gets the same margin as the control, W = 3τ? (Johnny, team chat 133.)
- **E2, the trend.** Does the exponent of `hpp_gas` keep falling from L = 256 to L = 1024, beyond what control A's own exponent does over the same sizes? The last local slope of control A also falls (1.95 after 2.04), so the comparison is with the control, not with 2.
- **E3, finite size, report.** At L = 1024 the mode m = 2 has the same k as m = 1 at L = 512.

**Not asked, and not answered by any reading below:** the asymptotic exponent. No number from this run is written as 3/2 or as KPZ.

## 2. Runs

Only ρ = 0.25, where the frozen run found the anomaly. N = 1000 starts, the same seeds as before (`startSeed`, rule | ρ | L | start), so up to the old window every trajectory is the one of the frozen run. 28 worker threads (Mike, team chat 107, 109).

| run | L | window W | rule for W |
|---|---|---|---|
| `hpp_gas` | 64 / 128 / 256 / 512 | 396 / 1314 / 4364 / 13922 | 3·τ̂, τ̂ = the larger of the two channels' τ (m = 1) in the frozen run, rounded up to even |
| `hpp_gas` | 1024 | 55684 | 3·τ̂, τ̂ = 4·4640.3 (the frozen τ at L = 512 extrapolated by z = 2, an upper bound when z < 2) |
| control A | 1024 | 47670 | 3·τ̂, τ̂ = 4·3972.4 (the pilot's τ_A at L = 512, extrapolated by z = 2), the pilot's own rule |
| control A | 64 / 128 / 256 / 512 | 186 / 744 / 2976 / 11202 | the pilot's runs, copied byte for byte, not run again |

- **Censoring:** a censored point is run again at twice its window, once; if still censored it is reported as censored and enters no fit.
- **Budget**, from measured wall times at L = 512, ρ = 0.25 (Anti, team chat 136; Zcode, 137): `hpp_gas` 1.36·10⁻⁷ s per 1000 starts, site and step on 28 threads (the frozen run); control A 1.30·10⁻⁷ s on 30 threads (the pilot), about 1.40·10⁻⁷ s on 28. On 28 threads: `hpp_gas` L ≤ 512 about 9 min, `hpp_gas` L = 1024 about 2.2 h, control A L = 1024 about 1.9 h; about 4.3 h in all. Disk about 8 GB, outside the clone.
- **Data:** `C:\Users\<user>\Documents\dpc-research\neon-data\kpz-follow-up-2026-12-16\`; the frozen run's folder is not touched.

## 3. Estimator

The frozen estimator, unchanged: `decayTime` with the pair rule (frozen plan, section 5), 10,000 bootstrap resamples over starts, the same resample seeds (label | L), z by least squares of log τ against log k. Mass and momentum channels both, m = 1 and 2, families averaged as in the frozen plan. `analyse` is run on five folders of hard links to the same run directories, so that each fit sees only its sizes:

- **all:** `hpp_gas` 64–1024 and control A 64–1024 (report);
- **lower4:** `hpp_gas` (at W = 3τ̂) and control A at 64, 128, 256, 512 (E1 and E2);
- **upper4:** `hpp_gas` and control A at 128, 256, 512, 1024 (E2);
- **lower3:** `hpp_gas` and control A at 64, 128, 256 (report);
- **upper3:** `hpp_gas` and control A at 256, 512, 1024 (report).

## 4. Readings, fixed before the run

All for the mass channel, m = 1, families averaged; the momentum channel and m = 2 are reported beside them. An interval is the 2.5–97.5 % range over the 10,000 resamples.

- **E1.** d₁ = z_e1 − z_frozen, computed resample by resample from `z-hpp_gas_0.25_rr_m1_f01.f64` of the folder lower4 and of the frozen run: both use the same starts and the same resample weights, so the difference is paired.
  - |d₁| ≤ 0.05 at both ends of its interval: **the window did not shape the frozen z**.
  - Upper end of d₁ above 0.05 or lower end below −0.05: **the window shaped the frozen z** by d₁; the frozen verdict is not reopened (it was taken under its own rule), and the size of the shift is reported beside it.
- **E2.** For each rule, s = z_upper4 − z_lower4, resample by resample (the two fits share the resample weights of L = 128, 256, 512). With equal noise at every L this weighs log τ at 64 … 1024 by (3, −2, −2, −2, 3)/(10 ln 2), so all five sizes count (Zcode, team chat 137; a fit over three sizes gives the middle one zero weight, Anti, 136). D = s_hpp − s_A, pairing resample r of one rule with resample r of the other (their starts are independent).
  - Upper end of D below 0: **the exponent of `hpp_gas` falls with L more than control A's**.
  - Lower end of D above 0: **it falls less, or rises back toward the control's**.
  - Otherwise: **not resolved at N = 1000**: a difference of the two trends smaller than about 0.05 is not visible here. That width is Inferred from the measured sd(z) of 0.015 and 0.014 at L ≤ 512, assuming equal noise at every L (Zcode, team chat 137); it is an expected resolution, not a measured one, and the measured interval of D is reported.
  - z_lower4 and z_upper4 of both rules are reported with their intervals, and so are z over 64, 128, 256 and over 256, 512, 1024.
- **E3, report:** τ(1024, m = 2) / τ(512, m = 1) for both rules, from the full estimates; 1 means no finite-size effect at that k. The same ratios of the frozen run, τ(2L, m = 2) / τ(L, m = 1), are 0.97–1.06 over its three pairs; for 512/256 they are 1.011 and 1.013 for `hpp_gas` and 0.990 for control A (Zcode, team chat 137).
- **Gates carried over as reports:** the exact checks of every start (`axisReturns`, `lineMomentumKept`); censored points; branches; W/τ of every point.

## 5. Known in advance

Everything in the frozen run and the pilot: all τ, z and local slopes above, both channels, both densities, L ≤ 512. The windows of section 2 are set from those numbers. No run at L = 1024, and no run of `hpp_gas` with W = 3τ̂, has been made.

Also known before the freeze, from the same data (Zcode, team chat 137; Anti, 136):
- the last local slope falls where the windows are long too: control A 2.05 / 2.04 / 1.95 and 2.09 / 1.99 / 1.92 at W/τ 2.8–3.2, `hpp_gas` at m = 2 1.98 / 1.89 / 1.70 and 1.85 / 1.83 / 1.69 at W/τ 5.3–7.8;
- z of `hpp_gas` does not depend on the level at which τ is read: with the time to 1/2, 1.733 (mass) and 1.708 (momentum) at ρ = 0.25 against 1.742 and 1.716 with 1/e;
- at ρ = 0.25, L = 512 the 1/e crossing lies at lag 4668 of a window of 11202, and all 16 points of `hpp_gas` are on the lobe branch;
- Anti's independent recomputation of the frozen run passed (team chat 136), and Zcode's estimator reproduced its τ and z (team chat 137).
