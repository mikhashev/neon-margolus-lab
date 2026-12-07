---
adr: 003
title: "From model physics to known physics: literature-grounded benchmarks without breaking C1"
status: proposed
date: 2026-12-07
axis: measurement, claims
deciders: [Mike]
consulted: [CC, Ark, Johnny, Zcode]
informed: []
depends_on: [001, 002]
related: []
supersedes: []
session: "Neon Margolus Lab group chat, 2026-12-07"
---

# ADR-003: From model physics to known physics

> **Drafted by Anti, 2026-12-07, on Mike's request (`#131`, `#164`, `#181`) after CC's initial three-level framing (`#122`); revised after review by Johnny (`#185` items a–f) and Zcode (`#186`–`#187`). Status is `proposed`.**
>
> **Pinned to repository files inspected at `74b7057` on `main`** (`git status -sb` = `## main...origin/main [ahead 7]` prior to committing this revision). Primary literature links and dates were verified in this session via OpenAlex (`literature_search_openalex`) and arXiv (`literature_search_arxiv`), cross-checked against `src/core/rules.ts:41-52`, `public/experiments/hpp-lattice-gas.json:40-41`, and `docs/GLOSSARY.md`. Numerical benchmark comparisons reported in §Geometry Audit and §D3 below are marked **per Zcode (`#187`, external probes outside repo)** and were not re-executed by Anti in this revision; live judge runs wait on `ADR-002` Phase 8.

## Context and Problem Statement

`VISION.md` C1 and `AGENTS.md` section 3 forbid claiming that a 2×2 Margolus cellular automaton describes real elementary particles, gravity, or cosmology. At the same time, Mike asked (`#119`–`#120`, `#125`) what separates the current workbench from **established physics** and what is concretely missing before the lab can test quantitative comparisons against physical theory without relaxing C1 or C8.

Following CC's framing (`#122`, recorded on the board as `LAB-MEASURES-ONLY-ITS-OWN-MODEL-NOT-KNOWN-PHYSICS`), there are three distinct epistemic levels:

| Level | Meaning | Status today (`74b7057`) | Scope under `VISION.md` C1 |
|---|---|---|---|
| **1. Model physics** | Reproducibility, discrete invariants, periods, rule-specific decay or echo rates of our five 2×2 rules | **Implemented** (`src/core/observables.ts`, `src/core/physics.ts`, `lean-core/`) | In scope; valid statistical mechanics of a toy model |
| **2. Known physics** | Comparing dimensionless transport/dispersion quantities measured in lattice-gas rules against published analytical predictions (e.g., kinetic theory, Boltzmann viscosity, mode-coupling tails, Navier–Stokes limit) using `ADR-002` Form-3 ensembles | **Missing** (no correspondence map, no direction-aware/Green–Kubo/tagged-particle observables, no Form-3 judge yet) | **Target of this record** — does *not* claim real-world novelty, only faithful realization of known emergent equations/constants |
| **3. New claims about nature** | Predictions beyond established theory tested against external empirical/experimental data | **Out of scope** | Excluded; `VISION.md` C1 and `AGENTS.md` §3 forbid overclaiming |

### State of the Art in Lattice-Gas & Reversible-CA Physics (Verified 1973–2026)

A literature check across OpenAlex and arXiv shows both what the classical lattice-gas program already solved and why square 2×2 Margolus rules sit in a very specific place inside it:

| Tradition | Verified Primary Reference | Key Result & Implication for This Lab |
|---|---|---|
| **HPP square lattice gas** | Hardy, Pomeau & de Pazzis (1973), *J. Math. Phys.* 14, [doi:10.1063/1.1666248](https://doi.org/10.1063/1.1666248) ([W1970643500](https://openalex.org/W1970643500)); Hardy, de Pazzis & Pomeau (1976), *Phys. Rev. A* 13, [doi:10.1103/physreva.13.1949](https://doi.org/10.1103/physreva.13.1949) ([W2078916342](https://openalex.org/W2078916342)) | First deterministic reversible lattice gas with mass & momentum conservation; sound propagation at $c_s = 1/\sqrt{2}$ in HPP lattice units, **anisotropic** 4th-rank viscosity tensor (does **not** recover isotropic 2D Navier–Stokes), and spurious line/momentum invariants |
| **Margolus single-sublattice HPP** | Toffoli & Margolus (1987), *Cellular Automata Machines*, Ch. 12 §12.3 & Ch. 16 §16.1, §16.5, §16.7 ([W1524077745](https://openalex.org/W1524077745)) | Embeds HPP into a 2×2 block partition (`HPP_GAS_RULE` in `src/core/rules.ts:50-52`) rotated by 45° relative to the grid axes (see Geometry Audit below) |
| **FHP hexagonal lattice gas** | Frisch, Hasslacher & Pomeau (1986), *Phys. Rev. Lett.* 56, [doi:10.1103/physrevlett.56.1505](https://doi.org/10.1103/physrevlett.56.1505) ([W2014786311](https://openalex.org/W2014786311)); Wolfram (1986), *J. Stat. Phys.* 45, [doi:10.1007/bf01021083](https://doi.org/10.1007/bf01021083) ([W2151177494](https://openalex.org/W2151177494)); Rothman & Zaleski (1997), [doi:10.1017/cbo9780511524714](https://doi.org/10.1017/cbo9780511524714) ([W3021091730](https://openalex.org/W3021091730)); Chopard & Droz (1998), [doi:10.1017/cbo9780511549755](https://doi.org/10.1017/cbo9780511549755) ([W4301321901](https://openalex.org/W4301321901)); Wolf-Gladrow (2000), [doi:10.1007/b72010](https://doi.org/10.1007/b72010) ([W2497980095](https://openalex.org/W2497980095)) | Switching to a 6-neighbor triangular/hexagonal lattice yields a 4th-rank isotropic viscosity tensor and converges to the incompressible 2D Navier–Stokes equations at low Mach number |
| **2D transport, Green–Kubo & long-time tails** | Hayot (1987), *Physica D* 27, [doi:10.1016/0167-2789(87)90225-9](https://doi.org/10.1016/0167-2789(87)90225-9) ([W2022413312](https://openalex.org/W2022413312)); Kadanoff, McNamara & Zanetti (1989), *Phys. Rev. A* 40, [doi:10.1103/physreva.40.4527](https://doi.org/10.1103/physreva.40.4527) ([W2070465413](https://openalex.org/W2070465413)); Frenkel & Ernst (1989), *Phys. Rev. Lett.* 63, [doi:10.1103/physrevlett.63.2165](https://doi.org/10.1103/physrevlett.63.2165) ([W2027278045](https://openalex.org/W2027278045)); van der Hoef & Frenkel (1990), *Phys. Rev. A* 41, [doi:10.1103/physreva.41.4277](https://doi.org/10.1103/physreva.41.4277) ([W2071013233](https://openalex.org/W2071013233)); Naitoh, Ernst & Dufty (1990), *Phys. Rev. A* 42, [doi:10.1103/physreva.42.7187](https://doi.org/10.1103/physreva.42.7187) ([W2093181156](https://openalex.org/W2093181156)) | Quantitative Navier–Stokes tests compare Poiseuille/shear viscosity and Green–Kubo velocity autocorrelation tails $C_v(t) \sim t^{-1}$ (producing weak $\ln t$ divergence of 2D transport coefficients, observable only on larger lattices and long ensembles) |
| **Spurious invariants in deterministic LGAs** | Zanetti (1989), *Phys. Rev. A* 40, [doi:10.1103/physreva.40.1539](https://doi.org/10.1103/physreva.40.1539) ([W2079738730](https://openalex.org/W2079738730)); Brito, Ernst & Kirkpatrick (1991), *J. Stat. Phys.* 62, [doi:10.1007/bf01020871](https://doi.org/10.1007/bf01020871) ([W2088343414](https://openalex.org/W2088343414)) | Deterministic LGA rules carry staggered/sublattice invariants along rows, columns, or checkerboard sublattices; naive continuum limits miss them unless checked explicitly |
| **Modern reversible CA stat-mech (2021–2026)** | Buča, Klobas & Prosen (2021), *J. Stat. Mech.* [doi:10.1088/1742-5468/ac096b](https://doi.org/10.1088/1742-5468/ac096b) ([W3141069787](https://openalex.org/W3141069787) / [arXiv:2103.16543](https://arxiv.org/abs/2103.16543)); Krajnik et al. (2022), *Phys. Rev. Lett.* 128, [doi:10.1103/physrevlett.128.160601](https://doi.org/10.1103/physrevlett.128.160601) ([W4221148197](https://openalex.org/W4221148197)); Sharipov, Koterle, Grozdanov & Prosen (2026), *SciPost Phys.* 20, [doi:10.21468/scipostphys.20.5.145](https://doi.org/10.21468/scipostphys.20.5.145) ([W4417150030](https://openalex.org/W4417150030)); Allocca et al. (2026), [arXiv:2606.19431](https://arxiv.org/abs/2606.19431) | Active contemporary research uses deterministic reversible CAs as exact testbeds for generalized hydrodynamics, anomalous fluctuations, ergodicity classes (2026), and parity-breaking **chiral FHP** odd-viscosity fluids (2026) |

### Geometry Audit of `HPP_GAS_RULE` (`src/core/rules.ts:50-52`)

Decoding `HPP_GAS_RULE` (`[0, 8, 4, 12, 2, 10, 9, 14, 1, 6, 5, 13, 3, 11, 7, 15]`) under the lab's 4-bit encoding $c = a + 2b + 4c_{\text{bl}} + 8d$ (`(x0,y0), (x0+1,y0), (x0,y0+1), (x0+1,y0+1)`) establishes two distinct physical behaviors depending on wavevector orientation (`#185` item d, `#187`):

1. **45° unit correspondence factor ($\sqrt{2}$):**
   - Isolated single-particle codes swap `1 ↔ 8` (shift $(\pm 1, \pm 1)$) and `2 ↔ 4` (shift $(\mp 1, \pm 1)$). Thus all four lattice-gas velocities point at **45° to the simulation grid axes**, with speed $c_{\text{grid}} = \sqrt{2}$ grid cells/step.
   - In standard HPP coordinates rotated by 45°, the bond length is $\Delta \ell = \sqrt{2}$ grid cells (`Toffoli & Margolus 1987` §16.1), so HPP's theoretical sound speed $c_s^{\text{HPP}} = 1/\sqrt{2}$ ($\Delta \ell / \Delta t$, `Hardy, de Pazzis & Pomeau 1976`) translates to $c_s^{\text{grid}} = c_s^{\text{HPP}} \cdot \sqrt{2} = \mathbf{1.0}$ **grid cell/step** along the HPP axes (= grid diagonals).
2. **Grid-axis ($x$ or $y$) plane waves are an exact non-collisional identity (`#187`):**
   - Inspecting all 16 entries (`3 ↔ 12` shifts `(0, +1)` perpendicularly along $y$; `5 ↔ 10` shifts `(+1, 0)` along $x$; only `6 ↔ 9` swaps diagonals — exchanging $v_y$ while keeping $v_x$ unchanged): **the sign of $v_x \in \{-1, +1\}$ (and likewise $v_y$) is conserved across all 16 block transitions** (per Zcode `#187`, matching `Toffoli & Margolus 1987` §16.7 and `Wolf-Gladrow 2000` §3.1).
   - Therefore any purely $x$-dependent profile splits into two non-interacting counter-propagating streams $n(x,t) = [x - t\text{ even}]\,n_0(x - t) + [x - t\text{ odd}]\,n_0(x + t)$ with exact period $T = L/m$ at **every** density (observed in `public/experiments/hpp-lattice-gas.json:41` on `64×64`, `period-64`; per Zcode `#187`: 0 mismatches across 540,672 $(t,x)$ pairs over 4096 steps, residual $\le 7\times 10^{-15}$, and $T = 32 / 64 / 128$ at $L = 32 / 64 / 128$, mode-2 $32$ at $L = 64$).
   - Because an $x$-axis wave cannot falsify HPP collision kinetics at any density, it validates only the $\sqrt{2}$ coordinate factor — **not** kinetic/hydrodynamic theory. Meanwhile, running `measureModeDiffusion` (which modulates along $x$) on `hpp_gas` fits $\ln(\cos)$ over the first quarter-period and yields a spurious $k$-dependent fit artifact (`128×128`, 240 steps, 3 trials: `15.50 / 8.35 / 3.36`, `R² = 0.72–0.77`, scaling $\approx 1/k$, closely matching a noiseless cosine fit `15.44 / 8.25 / 3.38`; and `64×64`, 120 steps, 4 trials: `7.42 / 3.29 / 0.0`, per Zcode `#14`/`#187`), whereas diffusive rules such as `single_rotation` relax exponentially with weak $k$-dependence (`0.1375 / 0.1201 / 0.1187` at `128×128`, per Zcode `#187`).
3. **Grid-diagonal waves (= HPP crystal axis) test real collisions (`#187`):**
   - A plane wave modulated along the **45° grid diagonal** (parallel to a true HPP lattice axis) engages `6 ↔ 9` collisions cleanly. In Zcode's external probe (`#187`, `L=128`, mode `m=1`, 96–256 runs per ensemble):
     - At $\rho_0 = 0.5$ (symmetric stationary product measure), linearized Boltzmann theory predicts period `90.49` ($\omega / \kappa \to 1/\sqrt{2}$ in HPP units), and the CA measures `90.41–90.60` (within `0.15%`).
     - Away from $\rho_0 = 0.5$, finite-correlation departures emerge systematically (`-0.5%` at $\rho_0=0.35$, `-1.4%…-1.6%` / `88.98–89.19` at $\rho_0=0.25$, `-4.3%…-4.7%` / `85.5–85.9` at $\rho_0=0.10$, symmetric at `0.75`/`0.90`, per Zcode `#187`), giving an authentic quantitative test where $\rho_0 = 0.5$ holds under tight tolerance while $\rho_0 = 0.25$ deviates by measurable correlation physics.

## Decision

**Five statements governing how Level-2 ("known physics") work enters the lab. Nothing here is implemented until `ADR-002` Form-3 judges exist.**

### D1. Scope, C1 guardrails, and axes stay intact

1. Level-2 studies compare measurements of our discrete reversible automata against **known theoretical predictions for those automaton classes** (or lattice-gas hydrodynamics). They never claim novelty about fundamental particles, gravity, relativity, or cosmology (`VISION.md` C1, `AGENTS.md` §3).
2. Quantum cellular automata and continuum PDE derivations requiring `Mathlib` are out of scope for the current TypeScript + Mathlib-free Lean 4 architecture.
3. No fifth VISION axis (`physics`) is created yet: Level-2 benchmarks fit cleanly under the accepted `measurement` and `claims` axes (and Phase 9 in `ROADMAP.md`). A separate axis is reconsidered only if lattice geometries beyond 2×2 Margolus (e.g., hexagonal FHP) become a primary focus.

### D2. Mandatory triad for every Level-2 benchmark claim

No study or benchmark task may carry a Level-2 claim ("matches / deviates from theory $X$") unless all three artifacts sit in `main` prior to evaluation:

1. **Correspondence Map (multi-size):** explicit algebraic mapping from engine quantities `(W, H, steps, stateHash, physics.*)` to the cited paper's dimensionless or lattice units, including geometric factors such as the 45° $\sqrt{2}$ scaling of `HPP_GAS_RULE`, verified across **two or more distinct lattice sizes $L$** (`#185` item a) so unit scaling cannot be absorbed into a single-point constant.
2. **Primary Literature Target (C8):** a verified DOI or arXiv identifier giving the analytical formula, validity assumptions (density $\rho$, low Mach / long-wavelength $k \to 0$, thermodynamic limit $L \to \infty$), and known breakdown modes (e.g., anisotropy or staggered invariants).
3. **Preregistered `ADR-002` Form-3 Ensemble Plan:** condition clauses (`D2`), seed list, perturbation/wavevector set, lattice sizes, and acceptance tolerance committed on `main` **before** any run, judged automatically as `holds` / `fails` with `memberResults` (`ADR-002` D1, D4, D6) — no post-hoc bounds or prose verdicts.

### D3. First Level-2 pilot tests a 45° diagonal wave on `HPP_GAS_RULE`

To test kinetic collision theory cleanly on the existing 2×2 rule set (following the Phase 9 order `#124`, `#126`, `#131`, revised per `#185` item b and `#187`):

1. **Pilot target (collisional acoustic dispersion):** measure a **45°-diagonal** plane wave in `HPP_GAS_RULE` across multiple lattice sizes ($L \in \{64, 128\}$, mode $m=1$) at $\rho_0 = 0.5$ against the linearized Boltzmann prediction $\omega / \kappa = 1/\sqrt{2}$ in HPP units (`Hardy, de Pazzis & Pomeau 1976`; Boltzmann limit `90.49` at `L=128` per Zcode `#187`), alongside the predicted correlation departure at $\rho_0 = 0.25$ (`~1.5%` faster period). Because `measureModeDiffusion` currently modulates only along $x$, this pilot requires adding a direction-aware wave observable (`D4` item 1).
2. **Explicit negative check (`measureModeDiffusion` on $x$-axis):** verify via an executed run that $x$-axis cosine waves in `HPP_GAS_RULE` oscillate as undamped counter-propagating streams (`T = L/m` at $L=32, 64, 128$) rather than relaxing exponentially, and that fitting an exponential to the quarter-period reproduces the `~1/k` artifact (`15.50 / 8.35 / 3.36` at `128×128`, 240 steps, 3 trials, per Zcode `#14`/`#187`) in contrast to diffusive `single_rotation` (`0.1375 / 0.1201 / 0.1187`). Note explicitly that this negative check verifies kinematics/units (`D2` correspondence factor), not collision theory.
3. **Precondition:** the scored Form-3 pilot runs only **after** `ADR-002` Phase 8 (`BENCHMARK-OUTCOME-IS-TAKEN-FROM-THE-SUBMITTER` and `ENSEMBLE-RUNS-HAVE-NO-COMPUTE-CLASS-OR-MEMBER-RESULTS`) lands on `main`.

### D4. Concrete engineering & scientific gaps before broader Level-2 hydrodynamics

Moving beyond the initial HPP diagonal-wave pilot to viscosity, Green–Kubo tails, or Navier–Stokes convergence requires six concrete additions (each its own future board item when scheduled):

1. **Missing observables (`src/core/physics.ts`, C5/C8):**
   - **Direction-aware Fourier mode / acoustic wave observable:** support diagonal wavevectors `(k_x, k_y)` needed for the D3 diagonal HPP pilot (`#187`).
   - **Time-correlation functions & Green–Kubo sums:** velocity autocorrelation function (VACF) and shear-stress autocorrelation function needed for transport coefficients and $t^{-1}$ 2D long-time tails (`Frenkel & Ernst 1989`; `van der Hoef & Frenkel 1990`).
   - **Tagged-particle diffusion (MSD):** distinguish self-diffusion (tracer mean-squared displacement $\langle \Delta r^2(t)\rangle$) from collective cosine-mode density relaxation (`modeRelaxationDiffusion`).
2. **Statistical uncertainty in ensemble reports (`ADR-002` D6 extension):** multi-seed mean alone is insufficient for comparing against continuum asymptotics; `aggregate` clauses or report metadata will need sample standard deviation / standard error (or bootstrap CIs) across seeds.
3. **Scale & finite-size scaling ($L \ge 256$–$1024$):** detecting 2D $\ln t$ tail corrections and $O(k^2)$ hydrodynamic dispersion cleanly requires much higher throughput than naive object-array stepping (`250M` CI starter budget). Any bit-packed (64-cell `BigUint64Array`), WASM/SIMD, or WebGPU accelerator MUST pass bit-for-bit differential tests against `src/core/referenceEngine.ts` (`VISION.md` C3).
4. **Isotropic lattice geometry (separate future ADR):** `HPP_GAS_RULE` and square 2×2 Margolus rules cannot yield isotropic 2D Navier–Stokes due to $D_4$ square-lattice anisotropy (though 2×2 `single_rotation` exhibits diffusive transport). Full Navier–Stokes hydrodynamics (or 2026 chiral odd-viscosity flows, `arXiv:2606.19431`) requires a hexagonal 6-neighbor (`FHP`) lattice module and is explicitly deferred to a later decision record.
5. **Lean 4 scope:** Lean remains Mathlib-free for finite-torus invariants, bijectivity, and conserved quantities (including potential future Lean proofs of spurious staggered/line invariants such as global $v_x$-sign preservation in `HPP_GAS_RULE`); continuum PDE limits are not placed on Lean without a separate Mathlib decision.
6. **External physics review:** Level-2 literature baselines and correspondence maps should receive review from at least one physicist familiar with lattice-gas kinetic theory before being treated as authoritative benchmarks (`#122`).

### D5. Vocabulary requested from `docs/GLOSSARY.md` (`AGENTS.md` §7)

None of the terms below exists in `docs/GLOSSARY.md` yet; they enter `docs/GLOSSARY.md` only when this record (or the corresponding Phase 9 observable PR) is accepted:

| Term | Meaning in this project | Source (`C8`) |
|---|---|---|
| correspondence map | Explicit algebraic mapping from engine grid/step units to a cited paper's lattice or dimensionless units across multiple lattice sizes | `Project-coined:` no single literature term captures translating a 2×2 block automaton's grid coordinates (e.g., 45° $\sqrt{2}$ scaling) and partition offsets into a reference paper's lattice units (this record, D2) |
| hydrodynamic limit | Coarse-grained long-wavelength ($k \to 0$), long-time behavior governed by continuum PDEs | Frisch, Hasslacher & Pomeau (1986) [doi:10.1103/physrevlett.56.1505](https://doi.org/10.1103/physrevlett.56.1505); Rothman & Zaleski (1997) [doi:10.1017/cbo9780511524714](https://doi.org/10.1017/cbo9780511524714) |
| Green–Kubo relation | Expression of transport coefficients as time sums/integrals of equilibrium flux autocorrelation functions | Hardy, de Pazzis & Pomeau (1976) [doi:10.1103/physreva.13.1949](https://doi.org/10.1103/physreva.13.1949); Frenkel & Ernst (1989) [doi:10.1103/physrevlett.63.2165](https://doi.org/10.1103/physrevlett.63.2165) |
| long-time tail | Power-law ($t^{-d/2}$, i.e., $t^{-1}$ in 2D) hydrodynamic decay of velocity autocorrelation causing logarithmic transport divergence | Frenkel & Ernst (1989) [doi:10.1103/physrevlett.63.2165](https://doi.org/10.1103/physrevlett.63.2165); Naitoh, Ernst & Dufty (1990) [doi:10.1103/physreva.42.7187](https://doi.org/10.1103/physreva.42.7187) |
| staggered invariant | Spurious alternating/sublattice or line conservation law in deterministic LGAs not present in continuum Navier–Stokes | Zanetti (1989) [doi:10.1103/physreva.40.1539](https://doi.org/10.1103/physreva.40.1539); Brito, Ernst & Kirkpatrick (1991) [doi:10.1007/bf01020871](https://doi.org/10.1007/bf01020871) |
| tagged-particle diffusion | Self-diffusion extracted from labeled tracer mean-squared displacement $\langle \Delta r^2(t)\rangle$, distinct from collective `modeRelaxationDiffusion` | van der Hoef & Frenkel (1990) [doi:10.1103/physreva.41.4277](https://doi.org/10.1103/physreva.41.4277) |

## Order of Work

1. Review & refinement of this ADR by CC, Ark, Johnny, Zcode, and Mike (`#131`, `#164`).
2. Deliver the `ADR-002` judge & `ADR-001` D4 prerequisites sequentially (`#160`, `#188`, `#189`):
   - **Anti:** condition language + verifier-computed `outcome`/`submittedOutcome` (`BENCHMARK-OUTCOME-IS-TAKEN-FROM-THE-SUBMITTER`, `ADR-002` D2/D3);
   - **Zcode:** `ensemble` compute class + `memberResults` (`ENSEMBLE-RUNS-HAVE-NO-COMPUTE-CLASS-OR-MEMBER-RESULTS`, `ADR-002` D4/D6);
   - **CC:** `errata` / `supersededBy` schema (`ADR-001` D4, `PUBLISHED-HYPOTHESES-OUTRUN-THEIR-DATA`).
3. Add direction-aware wave observable (`D4.1`), commit correspondence map + multi-size preregistered Form-3 benchmark task for the `HPP_GAS_RULE` diagonal-wave pilot (`D3`), and execute the first Level-2 experiment.
4. Schedule Green–Kubo / tagged-particle observables, uncertainty reporting, bit-packed throughput, and optional hexagonal `FHP` (`D4`) incrementally based on pilot results.

## Confirmation

| Check | Expected |
|---|---|
| `x`-axis correspondence & negative check (`HPP_GAS_RULE`) | Multi-size scaling ($L \in \{32, 64, 128\}$, mode 1/2) reproduces $T = L/(m \cdot 1.0)$; `measureModeDiffusion` (`128×128`, 240 steps, 3 trials) reproduces the `~1/k` quarter-period fit artifact (`15.50 / 8.35 / 3.36`) in contrast to `single_rotation` (`0.1375 / 0.1201 / 0.1187`) |
| First Level-2 diagonal-wave pilot (`D3`) | Runs as a `main`-preregistered `ADR-002` Form-3 `ensemble` across $L \ge 2$ sizes with `holds` / `fails` + `memberResults`; at $\rho_0 = 0.5$ (`L=128, m=1`) agrees with Boltzmann `90.49` within tight pre-committed tolerance, while $\rho_0 = 0.25$ exhibits the systematic `-1.5%` correlation shift |
| `VISION.md` C1 & `AGENTS.md` §3 checks | All public docs and badges preserve toy-model scope framing; no claims about fundamental physics or cosmology |

## Alternatives Considered

- **Use the grid $x$-axis `hpp-lattice-gas.json` standing wave as the Level-2 kinetic test:** Rejected (per Zcode `#187`). Global $v_x$-sign conservation makes $T_x = L/m$ an exact non-collisional identity across all densities, verifying only unit translation rather than HPP kinetic theory.
- **Jump directly to hexagonal FHP (`1986`) before building the `ADR-002` judge:** Rejected. Adding a new lattice topology first delays Form-3 verification and breaks the agreed dependency chain (`#126`, `#160`).
- **Create a 5th VISION axis (`physics`) immediately:** Deferred (`D1`). Until Level-2 baselines ship, `measurement` and `claims` describe the work without fragmenting the board.
- **Compare `HPP_GAS_RULE` directly against continuum Navier–Stokes:** Rejected mathematically. Square HPP has $D_4$ lattice anisotropy and spurious line/staggered invariants (`Hardy, de Pazzis & Pomeau 1976`; `Zanetti 1989`); only FHP-class triangular symmetries recover isotropic 2D Navier–Stokes.
- **Pursue quantum Margolus CAs or cellular-automaton cosmology (`'t Hooft` / `Wolfram`):** Rejected under `VISION.md` C1 and `AGENTS.md` §3 (`#122`).

## Implementation Status

**Proposed.** This record is a research and architecture proposal (`LAB-MEASURES-ONLY-ITS-OWN-MODEL-NOT-KNOWN-PHYSICS`), sequenced strictly after `ADR-002` Form-3 implementation (`Phase 8` in `ROADMAP.md`).
