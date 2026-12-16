# Glossary

One heading per word the project uses in a specific sense. The **Meaning** line paraphrases
the document that owns the word; the **Defined in** line is that document, and it wins
whenever the two disagree. This file points, it does not define: a term without a source
does not belong here, and a term whose only source is code says so. Before naming a new
file, function, field, operation or concept, search this file first (`AGENTS.md` section 7);
a word the glossary lacks is a question to the maintainer before the code, not after it.

**Names are checked against the science, not only against this file.** A new name for a
physical quantity, procedure, model or result is taken from the primary literature and must
mean there what it means here. Cite the source (DOI, arXiv or OpenAlex id) in the commit or
review that introduces the name, and in **Defined in** when the term enters this file. A name
that is invented, or that the literature uses in another sense, is not used; where the code
already carries such a name, its term here says so and the rename goes to the board. Check
with a literature search, not from memory. Every term under **Model** and **Measurement** carries
at least one literature source in its **Defined in** line, or, for a name the project coined,
`Project-coined:` followed by why no standard word fits; a DOI attached only to pass the check
would be the false citation this rule forbids (Johnny, team chat #96). `tests/glossary-sources.test.ts`
enforces that one of the two is present (Mike's call, team chat #81), and whether the source is the
right one stays a review question.

Each term is a `###` heading with labelled lines under it, in this order: **Met in**,
**Meaning**, **Defined in**. The layout is the one dpc-messenger uses, and its
`tools/backlog/glossary_check.py` reads it: a term without a **Defined in** line is refused,
and a link that resolves to nothing is reported.

**Met in** says where a reader meets the word, in one or more of four tokens. `code`: an
identifier or comment in the source. `rules`: a document the project works by (AGENTS.md,
CONTRIBUTING.md, a decision record). `screen`: text the web app shows a person. `protocol`:
an operation, argument or field of the agent protocol or of a submission bundle, the part
external agents read. Two tokens on one term are two places one word is met, never two
meanings.

## Model

### Margolus neighborhood

- **Met in:** code, rules, screen
- **Meaning:** The 2×2 block partition of the lattice on which the rule acts; the partition shifts by one cell in each direction on alternate steps, so information crosses block boundaries. In cellular automata literature, the general class is also called a *block* or *partitioning* cellular automaton.
- **Defined in:** [llms.txt — Model Scope](../public/llms.txt#model-scope--disclaimer); code at [src/core/engine.ts](../src/core/engine.ts) (`applyPartitionFast`, phase `0` aligned to even coordinates); primary literature: Margolus (1984) [doi:10.1016/0167-2789(84)90252-5](https://doi.org/10.1016/0167-2789(84)90252-5) ([W2016397907](https://openalex.org/W2016397907)), Toffoli & Margolus (1987) ([W1524077745](https://openalex.org/W1524077745)), Kari (2001) [doi:10.46298/dmtcs.2297](https://doi.org/10.46298/dmtcs.2297) ([W1883422274](https://openalex.org/W1883422274)).

### partition phase

- **Met in:** code, protocol
- **Meaning:** Which of the two alternating block-partition alignments the next step uses, `0` or `1`; exposed as `nextPhase` and flipped after every step. Part of the full state: two fields with equal cells and different phases are distinct configurations.
- **Defined in:** [src/core/engine.ts](../src/core/engine.ts) (`nextPhase`, "applies rule on partition offsets[nextPhase], flips nextPhase ^= 1"); [llms.txt §2](../public/llms.txt#2-scientific-observables--rule-algebra) (`measureTrajectory` recurrence on `(cells, nextPhase)`); primary literature: Margolus (1984) [doi:10.1016/0167-2789(84)90252-5](https://doi.org/10.1016/0167-2789(84)90252-5) ([W2016397907](https://openalex.org/W2016397907)), Kari (2005) [doi:10.1016/j.tcs.2004.11.021](https://doi.org/10.1016/j.tcs.2004.11.021) ([W2022060148](https://openalex.org/W2022060148)).

### block code

- **Met in:** code, protocol
- **Meaning:** The integer `0..15` encoding a 2×2 Boolean block (`[[a, b], [c, d]]` maps to `a + 2*b + 4*c + 8*d`, standard 4-bit binary indexing of 2×2 Margolus cells). Rule lookup tables, block histograms and single-cell block counts are indexed by it.
- **Defined in:** [llms.txt §2](../public/llms.txt#2-scientific-observables--rule-algebra) ("Block encoding"); primary literature: Toffoli & Margolus (1987) ([W1524077745](https://openalex.org/W1524077745)), Kari (2001) [doi:10.46298/dmtcs.2297](https://doi.org/10.46298/dmtcs.2297) ([W1883422274](https://openalex.org/W1883422274)).

### rule table

- **Met in:** code, protocol, screen
- **Meaning:** A 16-entry local block transition table (`{0..15} -> {0..15}`). Reversible globally iff it is a bijection on `0..15`; `analyzeRule` reports its permutation cycles, order, parity and fixed points.
- **Defined in:** [llms.txt §2](../public/llms.txt#2-scientific-observables--rule-algebra) (`analyzeRule`); tables in code at [src/core/rules.ts](../src/core/rules.ts); primary literature: Kari (2005) [doi:10.1016/j.tcs.2004.11.021](https://doi.org/10.1016/j.tcs.2004.11.021) ([W2022060148](https://openalex.org/W2022060148)), Morita (2008) [doi:10.1016/j.tcs.2008.01.041](https://doi.org/10.1016/j.tcs.2008.01.041) ([W1998896169](https://openalex.org/W1998896169)).

### BBM

- **Met in:** code, rules, screen, protocol
- **Meaning:** Margolus's 1984 Billiard-Ball Model cellular automaton (`BBM-CA`) implementing Fredkin & Toffoli's conservative billiard-ball logic; the base rule `BBM_RULE` / `BASE_RULE` (`1↔8, 2↔4, 6↔9`). Rule id `bbm`.
- **Defined in:** [llms.txt — Model Scope](../public/llms.txt#model-scope--disclaimer); [src/core/rules.ts](../src/core/rules.ts); primary literature: Fredkin & Toffoli (1982) [doi:10.1007/bf01857727](https://doi.org/10.1007/bf01857727) ([W4251109627](https://openalex.org/W4251109627)), Margolus (1984) [doi:10.1016/0167-2789(84)90252-5](https://doi.org/10.1016/0167-2789(84)90252-5) ([W2016397907](https://openalex.org/W2016397907)).

### canonical rules

- **Met in:** code, protocol
- **Meaning:** The five named rule tables the lab ships and the Lean core proves bijective: `bbm`, `critters`, `hpp_gas`, `single_rotation`, `rotation_cw`. Listed by `listRules`. `hpp_gas` is the book's HPP-GAS (Toffoli & Margolus 1987, section 12.3, table 12.4), the single-sublattice Margolus realisation of HPP (book section 16.5); the former alias `tm_gas` was removed, since the book's TM-GAS (section 12.7) is a different, phase-dependent rule. `critters` is the time-reversed orientation `Critters*` of the book's table (noted in `src/core/rules.ts`). The former alias `pair_rotation` of `single_rotation` was removed: only single-particle blocks rotate, two-particle blocks stay fixed.
- **Defined in:** [src/core/rules.ts](../src/core/rules.ts) (`CANONICAL_RULES`); [llms.txt — Changelog 1.8.0, 2.3.0](../public/llms.txt#changelog-summary); primary literature: Hardy, de Pazzis & Pomeau (1976) [doi:10.1103/physreva.13.1949](https://doi.org/10.1103/physreva.13.1949) ([W2078916342](https://openalex.org/W2078916342)), Toffoli & Margolus (1987) ([W1524077745](https://openalex.org/W1524077745)).

### torus

- **Met in:** code, rules, screen
- **Meaning:** Periodic 2D boundary conditions in both axes ($(\mathbb{Z}/W\mathbb{Z}) \times (\mathbb{Z}/H\mathbb{Z})$); every neighborhood, distance and center of mass is periodic. Width and height are even so both Margolus partitions tile the lattice cleanly.
- **Defined in:** [llms.txt](../public/llms.txt) (header and §2: torus edges, toroidal centre of mass, periodic displacement `wrapDelta`); standard lattice-gas literature: Chopard & Droz (1998) [doi:10.1017/cbo9780511549755](https://doi.org/10.1017/cbo9780511549755) ([W4301321901](https://openalex.org/W4301321901)).

### step

- **Met in:** code, protocol, screen
- **Meaning:** One global discrete time evolution: apply the rule table to every 2×2 block of the current partition, then flip `nextPhase`; `stepCount` counts steps. A backward step flips `nextPhase` first, then applies the inverse table on that partition.
- **Defined in:** [src/core/engine.ts](../src/core/engine.ts) (`step`, `stepBackward`, `stepCount`); primary literature: Kari (2005) [doi:10.1016/j.tcs.2004.11.021](https://doi.org/10.1016/j.tcs.2004.11.021) ([W2022060148](https://openalex.org/W2022060148)).

## Measurement

### observable

- **Met in:** code, protocol, screen
- **Meaning:** A deterministic, non-mutating measurement of the current configuration (non-overlapping active-partition 2×2 block Shannon entropy `blockEntropyBits`, active perimeter, correlations, center of mass, activity), returned by `measureObservables`.
- **Defined in:** [llms.txt §2](../public/llms.txt#2-scientific-observables--rule-algebra); [AGENTS.md §3](../AGENTS.md#3-scientific-rigor--reversibility-integrity) (non-mutating, exact tests); standard statistical-mechanics definition: Hansen & McDonald (2013) [doi:10.1016/c2010-0-66723-x](https://doi.org/10.1016/c2010-0-66723-x) ([W4236542678](https://openalex.org/W4236542678)).

### structure factor

- **Met in:** code, protocol, screen
- **Meaning:** Static structure factor $S(\mathbf{k}) = |\mathrm{FFT}(\delta\rho)|^2 / N_{\mathrm{live}}$ over the periodic lattice ($\delta\rho = c - \rho$, with $S(0) = 0$), radially averaged into `radialBins`. By Parseval's theorem for binary occupation, averaging $S(\mathbf{k})$ over all $W \times H$ Fourier modes (including the zero DC mode) equals `1 − ρ` for every configuration.
- **Defined in:** [llms.txt §2](../public/llms.txt#2-scientific-observables--rule-algebra) (`measurePhysics.structureFactor`); primary statistical-mechanics definition: Hansen & McDonald (2013) [doi:10.1016/c2010-0-66723-x](https://doi.org/10.1016/c2010-0-66723-x) ([W4236542678](https://openalex.org/W4236542678)).

### parsevalMeanS

- **Met in:** code, protocol
- **Meaning:** Project-coined identifier (not a standard literature term) for the sum-rule check `sumAllS / (W × H)` over all $W \times H$ Fourier grid modes (with DC set to `0`), equal to `expectedWhiteNoiseS = 1 − ρ` by Parseval's identity for any binary configuration (`expectedWhiteNoiseS` is likewise a project-coined name for that random-uncorrelated-gas identity value).
- **Defined in:** [llms.txt §2](../public/llms.txt#2-scientific-observables--rule-algebra); code at [src/core/physics.ts](../src/core/physics.ts) (`computeStructureFactor`). Project-coined: the literature states the sum rule but gives the check no name. The underlying identity is in Hansen & McDonald (2013) [doi:10.1016/c2010-0-66723-x](https://doi.org/10.1016/c2010-0-66723-x) ([W4236542678](https://openalex.org/W4236542678)).

### canonical momentum

- **Met in:** code, protocol
- **Meaning:** `(px, py)` counted from single-cell 2×2 blocks on the active partition (`px = n1 − n2 + n4 − n8`, `py = n1 + n2 − n4 − n8`). Distinct from the 1-step displacement current `(jx, jy)`. **Conflicts with primary literature (under review on the board):** in physics, *canonical momentum* means the Hamiltonian conjugate momentum $p_i = \partial L / \partial \dot{q}_i$, not a 2×2 block population count; furthermore, this corner-to-diagonal mapping matches true 1-step velocity only for BBM/HPP-like rules, not `rotation_cw`, `single_rotation`, or `critters`. **Decided rename (Mike, team chat #81):** `isolatedParticleMomentum`, after the "isolated particle" of Toffoli & Margolus (1987), Fig. 12.3, and the lattice-gas momentum convention sum of c_i n_i (Chopard & Droz 1998); the code and protocol rename is open on the board.
- **Defined in:** [llms.txt §2](../public/llms.txt#2-scientific-observables--rule-algebra) (`measurePhysics.momentum`); lattice-gas momentum conventions in Chopard & Droz (1998) [doi:10.1017/cbo9780511549755](https://doi.org/10.1017/cbo9780511549755) ([W4301321901](https://openalex.org/W4301321901)), Wolf-Gladrow (2000) [doi:10.1007/b72010](https://doi.org/10.1007/b72010) ([W2497980095](https://openalex.org/W2497980095)).

### mode relaxation diffusion

- **Met in:** code, protocol, screen
- **Meaning:** Spatial diffusivity `D` fitted from the exponential decay of a sinusoidal cosine density perturbation, $M(t) = \frac{2}{WH}\sum c(x,y)\cos(kx) \approx M(0)e^{-Dk^2 t}$ (`scope: "rule-ensemble-probe"`, `usesCurrentField: false`). Written as `claimed.physics.modeRelaxationDiffusion` and passed as `physicsOptions.modeRelaxationDiffusion`; the operation `measureDiffusion` keeps its name (Mike, team chat #81). **Former name `modeDiffusion`, not used for new fields:** in optical fibers, waveguides and acoustics, *mode diffusion* means random power diffusion between propagation mode numbers in mode space, whereas this lattice-gas procedure measures spatial diffusivity via *Fourier-mode density relaxation*. Records published before 2.5.0 keep `modeDiffusion` and the verifier reads it, and `physicsOptions.modeDiffusion` is still accepted, never both in one place (option A of team chat #286, Mike #290). Internal names (`measureModeDiffusion`, `ModeDiffusionResult`, the layer `mode-diffusion`) are not protocol fields and are unchanged. `amplitudeChangesSign` (in the result of `measureDiffusion`) is `true` when `normalizedAmplitude` falls below `-0.15` anywhere in the whole `series`, the mirror of the `0.15` cutoff of the fit: the wave inverts instead of relaxing, and `D` is then not a diffusion coefficient. Observed for `hpp_gas` (an axis-aligned wave in this single-sublattice Margolus realisation inverts fully), not for `bbm`, `critters`, `single_rotation`. It reports what the series shows and claims no mechanism (option 3A of team chat #286, Mike #290; Anti #288). A record does not carry it: the verifier recomputes it, the catalogue lists it beside the record's `D`, and when it is `true` the CI report and the Issue card say that `D` is not a diffusion coefficient (option C of team chat #310, Mike #61).
- **Defined in:** [llms.txt §2](../public/llms.txt#2-scientific-observables--rule-algebra) (`measureDiffusion`); [AGENTS.md §3](../AGENTS.md#3-scientific-rigor--reversibility-integrity); the time relaxation of a sinusoidal modulation of the concentration in d'Humières, Lallemand & Searby (1987), *Complex Systems* 1, 633–647 ([W2552364622](https://openalex.org/W2552364622)), p. 636 (Anti, team chat #67); lattice-gas density-mode relaxation in Frisch, Hasslacher & Pomeau (1986) [doi:10.1103/physrevlett.56.1505](https://doi.org/10.1103/physrevlett.56.1505) ([W2014786311](https://openalex.org/W2014786311)), Chopard & Droz (1998) [doi:10.1017/cbo9780511549755](https://doi.org/10.1017/cbo9780511549755) ([W4301321901](https://openalex.org/W4301321901)), Wolf-Gladrow (2000) [doi:10.1007/b72010](https://doi.org/10.1007/b72010) ([W2497980095](https://openalex.org/W2497980095)).

### density perturbation

- **Met in:** code, protocol
- **Meaning:** The operation `measureDensityPerturbation` (`scope: "rule-ensemble-probe"`, `usesCurrentField: false`): the relaxation of an initial periodic density perturbation $\rho_0 + A\cos(\mathbf{k}\cdot\mathbf{r})$ along any lattice direction, on `trials` fields drawn from the active rule table; the live field is neither read nor changed, so the name says what is put in, not a property of the current field. `modeIndices` are the integer harmonic numbers $[m, n]$ on the torus; `waveVector` is $\mathbf{k} = [2\pi m/W, 2\pi n/H]$ in radians per cell and `wavenumberK` is $|\mathbf{k}|$, kept apart so that an integer pair is never read as a wave vector (Anti, team chat #67). `oscillationPeriod` is twice the mean step distance between successive sign changes of the ensemble-mean amplitude, `null` when it changes sign fewer than twice; it says the mode oscillates, not why. Name chosen by Mike (option A″, team chat #69) after Anti's check of the sources (#67); `mode relaxation` and `perturbation relaxation` were set aside as not established in the lattice-gas literature, `sound wave` because the mode is not sound for every rule (#65, #67).
- **Defined in:** [llms.txt §2](../public/llms.txt#2-scientific-observables--rule-algebra) (`measureDensityPerturbation`); d'Humières & Lallemand (1987), *Complex Systems* 1, 599–632 ([W2727394065](https://openalex.org/W2727394065)), p. 613: "the relaxation of an initial periodic perturbation … where **k** is the wave vector of the perturbation" and "the density perturbation δρ(**r**, t)" (they perturb the velocity field; this probe perturbs the density); Frisch, d'Humières, Hasslacher, Lallemand, Pomeau & Rivet (1987), *Complex Systems* 1, 649–707 ([W1600883793](https://openalex.org/W1600883793)), p. 676: "density and velocity perturbations … propagate as sound waves"; Hardy, de Pazzis & Pomeau (1976) [doi:10.1103/physreva.13.1949](https://doi.org/10.1103/physreva.13.1949) ([W2078916342](https://openalex.org/W2078916342)), abstract: "Two hydrodynamical modes exist in the model: the sound waves and a kind of vorticity diffusion."

### Loschmidt echo

- **Met in:** code, protocol, screen
- **Meaning:** Classical forward–perturbation–backward echo test: evolve forward `steps`, flip 1 cell in a sibling clone at $t=T$, evolve both backward `steps` under the exact inverse dynamics, and measure the resulting Hamming distance and damage fraction (also called *damage spreading* in CA literature). Unlike continuous Hamiltonian echoes that perturb the backward generator, this CA echo perturbs the state once at reversal time. Today a single perturbation point; ensemble averaging is open on the board.
- **Defined in:** [llms.txt §2](../public/llms.txt#2-scientific-observables--rule-algebra) (`measureLoschmidtEcho`); primary literature: Peres (1984) [doi:10.1103/physreva.30.1610](https://doi.org/10.1103/physreva.30.1610) ([W2086818467](https://openalex.org/W2086818467)), Veble & Prosen (2004) [doi:10.1103/physrevlett.92.034101](https://doi.org/10.1103/physrevlett.92.034101) ([W2075969248](https://openalex.org/W2075969248)), Goussev et al. (2012) [doi:10.4249/scholarpedia.11687](https://doi.org/10.4249/scholarpedia.11687) ([W3037539694](https://openalex.org/W3037539694) / [arXiv:1206.6348](https://arxiv.org/abs/1206.6348)), Derrida & Pomeau (1986) [doi:10.1209/0295-5075/1/2/001](https://doi.org/10.1209/0295-5075/1/2/001) ([W2065178468](https://openalex.org/W2065178468)), Bagnoli & Rechtman (2000) [doi:10.1007/3-540-44929-9_18](https://doi.org/10.1007/3-540-44929-9_18) ([W1482917855](https://openalex.org/W1482917855) / [arXiv:cond-mat/9811159](https://arxiv.org/abs/cond-mat/9811159)).

### local particle count

- **Met in:** code, rules
- **Meaning:** The integer number of particles in a fixed region Ω of the lattice at one step, $N_\Omega(t) = \sum_{(x,y)\in\Omega} c(x,y)$, between 0 and $|\Omega|$, taken step after step as a series. It is a count, not a density: the local density is $N_\Omega/|\Omega|$ and, where wanted, is given as its own field. The function `measureLocalParticleCount` in `src/core/observables.ts` returns `counts` (after 0 to `steps` forward steps, the region a rectangle that wraps across the torus) and `area`, and puts the engine back unless `restore` is false; it is not an agent protocol operation yet (Mike, team chat 156). `scripts/audification.ts` plays it as a WAV from the boards' start state and prints the hash a board's stream will be checked against. The integer is what a board computes without floating point, what goes into its sound by **audification**, and what is compared bit for bit with TypeScript. The whole-lattice count is `liveCount` in `src/core/engine.ts`. Name chosen over `regionDensitySeries`, which called a count a density and whose phrase "region density" the lattice-gas literature does not use (Anti, team chat 137; CC, team chat 139; Mike, team chat 140).
- **Defined in:** spatial averages of the occupation numbers over a region give the coarse-grained ("meso-averaged") fields of lattice-gas hydrodynamics, Frisch, d'Humières, Hasslacher, Lallemand, Pomeau & Rivet (1987), *Complex Systems* 1, 649–707 ([W1600883793](https://openalex.org/W1600883793)), p. 676, "meso-averaged fields by taking spatial averages" (read by Anti, team chat 137); the local particle count is the sum such an average divides by the region's size.

### fold

- **Met in:** code
- **Meaning:** The average of a series at each phase of a fixed period: for a series S(t) of K whole periods of length N, F(φ) = (1/K) Σ_k S(φ + kN), φ = 0..N−1. The lab folds the **local particle count** at the torus size N, one phase bin per step of the period (`scripts/local-count-periodic-part.ts`; `withoutPeriodicPart` in `scripts/waveguide-probe.ts` subtracts it). The variance of the fold over φ is the share of the series' variance in the exact lines k·rate/N, up to a fold-noise bias of order 1/K.
- **Defined in:** "epoch folding" in Leahy, Darbro, Elsner, Weisskopf, Sutherland, Kahn & Grindlay (1983), *Astrophysical Journal* 266, 160–170, [doi:10.1086/160766](https://doi.org/10.1086/160766) ([W1993155883](https://openalex.org/W1993155883)), read in the ADS scan: "Our basic approach to epoch folding considers a data set of total length (including gaps) of T seconds, folded into n pulse phase bins at trial periods" (p. 163) and "the counts in each bin of a light curve obtained by folding at a given pulse period" (p. 170). Leahy et al. fold photon counts into bins at trial periods; the lab folds a count at a known period.

### periodic part

- **Met in:** code
- **Meaning:** The part of a series that repeats exactly with a given period, estimated by its **fold**; what is left after subtracting it is the non-periodic part. For the hpp_gas local particle count at the torus size it is what the column-pair and row-pair sum swap of ADR-003 (item 2) carries, heard as the **torus tone**. `scripts/local-count-periodic-part.ts` measures it against a first-order model in the column and row sums under the region.
- **Defined in:** the procedure is time domain averaging, which extracts the periodic waveform of a signal: McFadden (1987), "A revised model for the extraction of periodic waveforms by time domain averaging", *Mechanical Systems and Signal Processing* 1(1), 83–95, [doi:10.1016/0888-3270(87)90085-9](https://doi.org/10.1016/0888-3270(87)90085-9) ([W2065200290](https://openalex.org/W2065200290)), title and bibliographic record only (the paper is closed and was not read); the folded light curve of Leahy et al. (1983), [doi:10.1086/160766](https://doi.org/10.1086/160766), p. 170, read. "Part" is the code's plain word for that waveform; the literature's words are "periodic waveform" and the folded light curve, and they mean the same thing.

### split-half noise

- **Met in:** code
- **Meaning:** The noise of a **fold**, estimated from the series itself: the K periods are split into the first K/2 and the last K/2, each half is folded on its own into F₁ and F₂, and the noise of the full fold is the mean over phases of ((F₁ − F₂)/2)². The **periodic part** cancels in the difference, so what is left measures only the part that does not repeat. `scripts/local-count-periodic-part.ts` returns it as `splitHalfNoise` and tests the residual of its first-order model against it (H1 of the frozen plan of team chat 269; Zcode, team chat 268). The ratio of the two is a ratio of two noisy estimates with fewer degrees of freedom than phases, because the fold noise is correlated across neighbouring phases (team chat 276, 284).
- **Defined in:** the procedure is the (±) reference of evoked-response averaging, with the sign changed once halfway instead of at every other sample function: Schimmel (1967), "The (±) Reference: Accuracy of Estimated Mean Components in Average Response Studies", *Science* 157(3784), 92–94, [doi:10.1126/science.157.3784.92](https://doi.org/10.1126/science.157.3784.92) ([W2062209086](https://openalex.org/W2062209086)), abstract read (the paper is closed): "The (+/-) reference is defined as the result of alternate addition and subtraction and division by N (the number of sample functions)", and it "can be used as a measure of" the noise of the usual average. The name "split-half noise" was coined in the team (team chat 268) before this check; the literature's name is the (±) reference. The frozen plan carries the coined name and cannot change; the entry was added on Mike's word (team chat 287), and whether the code is renamed after the study is reported is a question for the maintainer.

### component tracking

- **Met in:** code, protocol
- **Meaning:** Connected-component labeling (4- or 8-connectivity) combined with equal-mass nearest-image periodic tracking between `t` and `t + Δt`, reporting unwrapped displacement, velocity, momentum and integer torus winding.
- **Defined in:** [llms.txt §2](../public/llms.txt#2-scientific-observables--rule-algebra) (`trackComponents`); connected-component labeling in Rosenfeld & Pfaltz (1966) [doi:10.1145/321356.321357](https://doi.org/10.1145/321356.321357) ([W2158240273](https://openalex.org/W2158240273)); particle tracking methodology in Crocker & Grier (1996) [doi:10.1006/jcis.1996.0217](https://doi.org/10.1006/jcis.1996.0217) ([W2042629182](https://openalex.org/W2042629182)).

### reversibility check

- **Met in:** code, protocol, screen
- **Meaning:** Empirical cycle-inversion self-test (`T^n` forward followed by `T^{-n}` backward, bit-for-bit comparison of cells, phase and `stepCount`). In a submission, `reversibilityCheckSteps` is the `n` the verifier replays.
- **Defined in:** [llms.txt §6](../public/llms.txt#6-submitting-experiments-to-the-community-database-for-ai-agents--humans) (`reversibilityCheckSteps`); [AGENTS.md §3](../AGENTS.md#3-scientific-rigor--reversibility-integrity); invertibility theory in Toffoli & Margolus (1987) ([W1524077745](https://openalex.org/W1524077745)), Morita (2008) [doi:10.1016/j.tcs.2008.01.041](https://doi.org/10.1016/j.tcs.2008.01.041) ([W1998896169](https://openalex.org/W1998896169)).

### cell-step

- **Met in:** code, protocol
- **Meaning:** Project unit of compute cost: one lattice cell advanced one step (equivalent to one *site update* in cellular-automata performance literature, typically benchmarked in MUPS — million site updates per second). The limit is that of the record's *compute class*: `25,000,000` on the relay, `50,000,000` in CI for any record, `250,000,000` in CI for an ensemble.
- **Defined in:** [llms.txt §6](../public/llms.txt#6-submitting-experiments-to-the-community-database-for-ai-agents--humans) (relay CPU guard, `E_COMPUTE_LIMIT`); [llms.txt §7](../public/llms.txt#7-agent-evaluation-polygon-run-passport-benchmarks--failure-preservation) (compute classes); [src/core/submission.ts](../src/core/submission.ts) (`COMPUTE_CLASS_CELL_STEPS`); CA site-update conventions in Chopard & Droz (1998) [doi:10.1017/cbo9780511549755](https://doi.org/10.1017/cbo9780511549755) ([W4301321901](https://openalex.org/W4301321901)).

### ensemble

- **Met in:** code, rules, protocol
- **Meaning:** A collection of runs prepared under the same plan and averaged over, in the statistical-mechanics sense. Two objects carry the one sense: the protocol scope `rule-ensemble-probe` averages over synthetic fields generated from the rule, and the ensemble form of a checkable hypothesis averages over the members of a plan. Who fixed the members is said by *preregistered* or "not preregistered", not by a second word.
- **Defined in:** [ADR-002](decisions/002-a-hypothesis-is-assessed-only-in-a-checkable-form.md) (D1); primary literature: Gibbs (1902), *Elementary Principles in Statistical Mechanics*, reissued Cambridge University Press 2010, [doi:10.1017/CBO9780511686948](https://doi.org/10.1017/CBO9780511686948).

### dynamic exponent

- **Met in:** rules, code
- **Meaning:** The exponent `z` in the scaling of a mode's relaxation time with its wave number, $\tau(k) \propto k^{-z}$ (equivalently, a peak's width grows as $t^{1/z}$), for long-wavelength equilibrium correlations. $z = 2$ is diffusion, the expected reading of the controls' mass channel; $z = 3/2$ is one-dimensional KPZ scaling; $z = 5/3$ is the standing Lévy peak of a one-dimensional fluid with two conserved fields. The diagonal-mode plan measures it as the negative slope of $\log \tau$ against $\log|\mathbf{k}|$ over four torus sizes at a fixed mode number, from the decay time τ of a correlation curve (team chat 92, 94).
- **Defined in:** Hohenberg & Halperin (1977), "Theory of dynamic critical phenomena", *Rev. Mod. Phys.* 49(3), 435–479, [doi:10.1103/RevModPhys.49.435](https://doi.org/10.1103/RevModPhys.49.435) ([W2066359652](https://openalex.org/W2066359652)), p. 440, eqs. (2.14)–(2.17): "ω_c(k) = k^z Ω(kξ)" is "the dynamic scaling assumption for the order parameter relaxation rate" (read); Kardar, Parisi & Zhang (1986), "Dynamic Scaling of Growing Interfaces", *Phys. Rev. Lett.* 56(9), 889–892, [doi:10.1103/PhysRevLett.56.889](https://doi.org/10.1103/PhysRevLett.56.889) ([W2087496472](https://openalex.org/W2087496472)), p. 889: "leading to an exact dynamic exponent z = 3/2"; p. 892: "With λ = 0, it corresponds to an ideal interface with χ = (2 − d)/2 and z = 2. For λ ≠ 0 we obtained a new universality class" (read; quoted in this entry wrongly, and on p. 891, as "For λ = 0 we obtain a new universality class" until an independent review found it, team chat 161; the page from Zcode, 164); Prähofer & Spohn (2004), *J. Stat. Phys.* 115(1–2), 255–279, [doi:10.1023/B:JOSS.0000019810.21828.fc](https://doi.org/10.1023/B:JOSS.0000019810.21828.fc) ([W1992118529](https://openalex.org/W1992118529) / [arXiv:cond-mat/0212519](https://arxiv.org/abs/cond-mat/0212519)), p. 2: "what can be obtained is the dynamic scaling exponent z = 3/2", p. 3, eq. (1.5) (read); Spohn (2014), *J. Stat. Phys.* 154(5), 1191–1227, [doi:10.1007/s10955-014-0933-y](https://doi.org/10.1007/s10955-014-0933-y) ([W1996561390](https://openalex.org/W1996561390) / [arXiv:1305.6412](https://arxiv.org/abs/1305.6412)), p. 10, eq. (3.27), and p. 17: "already noting the dynamical exponent 3/2" (read); Spohn & Stoltz (2015), *J. Stat. Phys.* 160(4), 861–884, [doi:10.1007/s10955-015-1214-0](https://doi.org/10.1007/s10955-015-1214-0) ([W2013808280](https://openalex.org/W2013808280) / [arXiv:1410.7896](https://arxiv.org/abs/1410.7896)), p. 6: "a dynamical exponent z = 3/2", p. 12: the width exponent "2/3 for the sound peak" (read). The literature spells it both ways, "dynamic exponent" (Kardar et al.; Prähofer & Spohn) and "dynamical exponent" (Spohn); the lab uses "dynamic exponent".

### KPZ

- **Met in:** rules
- **Meaning:** Kardar–Parisi–Zhang: the equation for a growing interface $h(x, t)$, $\partial_t h = \nu\nabla^2 h + (\lambda/2)(\nabla h)^2 + \eta$, and the universality class named after it. In one dimension the stationary two-point function broadens as $(\lambda_B t)^{-2/3} f_{\mathrm{KPZ}}((\lambda_B t)^{-2/3}(x - ct))$: the width grows as $t^{2/3}$ and the **dynamic exponent** is $z = 3/2$; with $\lambda = 0$ the class is diffusive, $z = 2$. The same equation governs a normal mode of one-dimensional nonlinear fluctuating hydrodynamics whose Euler current has a nonzero quadratic term, so a one-dimensional fluid with two conserved fields has one KPZ peak and one standing Lévy peak. In the lab the word names the reference that the diagonal-mode plan tests `hpp_gas` against, and nothing more: H1 asks only whether a channel's exponent is clearly below control A's, whether $z$ is near $3/2$ or $5/3$ is not stated as a finding, scaling functions are out of scope, and the result describes the lab's toy model (team chat 92, 94; AGENTS.md section 3).
- **Defined in:** Kardar, Parisi & Zhang (1986), *Phys. Rev. Lett.* 56(9), 889–892, [doi:10.1103/PhysRevLett.56.889](https://doi.org/10.1103/PhysRevLett.56.889) ([W2087496472](https://openalex.org/W2087496472)), p. 889, eq. (1): "The simplest nonlinear Langevin equation for a local growth of the profile", and "an exact dynamic exponent z = 3/2"; p. 892: "With λ = 0, it corresponds to an ideal interface with χ = (2 − d)/2 and z = 2" and "For λ ≠ 0 we obtained a new universality class" (read; quoted in this entry wrongly, and on p. 891, as "For λ = 0 we obtain a new universality class" until an independent review found it, team chat 161; the page from Zcode, 164); Spohn (2014) [doi:10.1007/s10955-014-0933-y](https://doi.org/10.1007/s10955-014-0933-y) ([W1996561390](https://openalex.org/W1996561390) / [arXiv:1305.6412](https://arxiv.org/abs/1305.6412)), p. 10, eqs. (3.26)–(3.27): the normal-mode equation "turns into the one-dimensional KPZ equation" (read); Spohn & Stoltz (2015) [doi:10.1007/s10955-015-1214-0](https://doi.org/10.1007/s10955-015-1214-0) ([W2013808280](https://openalex.org/W2013808280) / [arXiv:1410.7896](https://arxiv.org/abs/1410.7896)), p. 2: "one-dimensional Kardar-Parisi-Zhang (KPZ) equation"; p. 4, eq. (2.2); abstract: "a traveling peak with KPZ scaling function and a standing peak with a scaling function given by the completely asymmetric Levy distribution with parameter α = 5/3" (read); the scaling function: Prähofer & Spohn (2004) [doi:10.1023/B:JOSS.0000019810.21828.fc](https://doi.org/10.1023/B:JOSS.0000019810.21828.fc) ([W1992118529](https://openalex.org/W1992118529)), p. 3, eq. (1.5) (read). The 1986 paper does not use the abbreviation; it is the later literature's word.

### line momentum

- **Met in:** rules, code
- **Meaning:** The momentum carried along one lattice line and conserved on that line separately. In `hpp_gas` every particle moves along a diagonal of the cell lattice, so for direction (1, 1) the signed field $u(\mathbf{x}, t) = n(\mathbf{x}, t)\,\sigma(\mathbf{x}, t)$ has $\sigma = +1$ on block role `a`, $-1$ on `d` (in the partition about to act) and $0$ on `b` and `c`; its sum on each of the $L/2$ lines $x - y = \text{const}$ with an even constant never changes. Direction (1, −1) is the mirror image with roles `c` (+1) and `b` (−1), on the $L/2$ lines $x + y = \text{const}$ with an odd constant. So $L$ lines of an $L \times L$ torus carry one, and on one block the sum is the same identity as the column-pair and row-pair sum swap behind the **torus tone** (Anti, team chat 53 of 2026-12-15). It is an extra invariant of the square-lattice HPP gas, not a quantity of the continuum equations: the literature calls such invariants *spurious* or *staggered*. The diagonal-mode plan reads it as a channel, $J_k(t) = \sum_{\mathbf{x}} u\, e^{-i\mathbf{k}\cdot\mathbf{x}}$, longitudinal to each family of lines (team chat 94).
- **Defined in:** Project-coined: the sources describe the quantity and name its class, but give the quantity no name of its own, and no source read uses the phrase. HPP "momentum is conserved along each horizontal and vertical line", Frisch, d'Humières, Hasslacher, Lallemand, Pomeau & Rivet (1987), *Complex Systems* 1, 649–707 ([W1600883793](https://openalex.org/W1600883793)), p. 654, read; HPP "separately conserves the horizontal component of momentum on each horizontal row and the vertical component on each vertical column", Toffoli & Margolus (1990), *Physica D* 45(1–3), 229–253, [doi:10.1016/0167-2789(90)90185-R](https://doi.org/10.1016/0167-2789(90)90185-R) ([W2039585018](https://openalex.org/W2039585018)), p. 243, as quoted in [ADR-003](decisions/003-from-model-physics-to-known-physics.md), closed access, PDF not read; the class: Wolf-Gladrow (2000) [doi:10.1007/b72010](https://doi.org/10.1007/b72010) ([W2497980095](https://openalex.org/W2497980095)), section 3.8 "Zanetti ('staggered') invariants", pp. 132–133: "there may exist some invariants which involve quantities at different nodes and different time levels", and Exercise 46, "Can you find staggered invariants for HPP?", left unanswered (read); Zanetti (1989), "Hydrodynamics of lattice-gas automata", *Phys. Rev. A* 40(3), 1539–1548, [doi:10.1103/PhysRevA.40.1539](https://doi.org/10.1103/PhysRevA.40.1539) ([W2079738730](https://openalex.org/W2079738730)), title and bibliographic record only.

### site autocorrelation

- **Met in:** rules, code
- **Meaning:** The time correlation function of Margolus, Toffoli and Vichniac (1986), ν(t), in the lab's terms: for a Margolus rule, a site is a block of the partition about to act and a direction is a cell's role in it, so at even steps their double sum over sites and directions is a sum over cells, ν(l) = ⟨(1/N) Σ_x [n(x, t′ + l) − ρ̂][n(x, t′) − ρ̂]⟩ over time origins t′, with ρ̂ = M/N the start's own density. It is the correlation of one cell's occupation with itself, summed over the lattice; it is not the velocity autocorrelation of one tagged particle, which the lattice-gas literature also measures (Frenkel and Ernst 1989). Its tail exponent is read as the slope of log ν against log l.
- **Defined in:** [the exploratory plan](plans/hpp-gas-site-autocorrelation.md); code at [scripts/site-autocorrelation.ts](../scripts/site-autocorrelation.ts). Project-coined (Mike, team chat 173): the source names the function "the time autocorrelation function for velocity at a given site", and in the lattice-gas literature "velocity autocorrelation" means the tagged-particle function, a different quantity. Margolus, Toffoli and Vichniac (1986), "Cellular-Automata Supercomputers for Fluid-Dynamics Modeling", *Phys. Rev. Lett.* 56(16), 1694–1696, [doi:10.1103/PhysRevLett.56.1694](https://doi.org/10.1103/PhysRevLett.56.1694) ([W1971621716](https://openalex.org/W1971621716)), p. 1695: the definition of ν(t), and for HPP at ā = 1/4 "the predicted asymptotic exponent of −2/3 is attained within ±3%" (read, the authors' copy).

### fast channel

- **Met in:** rules, code
- **Meaning:** An outcome of the diagonal-mode plan's decision rule. A channel (mass or **line momentum**, at one density and mode number) with any point whose decay time τ is under 4 steps (`FAST_TAU_STEPS`) is reported as "not judged: fast channel" and does not count for H1; the rule is checked before every other verdict but "incomplete data". Without it a channel with no slow component would read τ ≈ 1.4 steps at every size, z ≈ 0, and pass as "anomalous": in the pilot the momentum channels of controls A and B, which conserve no line momentum, read 0.9–2.6 steps, and the mass channels 8.6 steps and more (Zcode, team chat 115, 120). The threshold was set from those control data, before any `hpp_gas` data. `summary.json` carries the smallest τ of every label as `minTau`, so a reader sees how far a verdict stands from the threshold. The word names a procedural outcome, an empirical cut at the sizes measured, not a claim about what kind of mode the channel is.
- **Defined in:** [the frozen diagonal-mode plan](plans/hpp-gas-diagonal-dynamic-exponent.md), section 5; code at [scripts/diagonal-dynamic-exponent.ts](../scripts/diagonal-dynamic-exponent.ts) (`FAST_TAU_STEPS`, `decide`). Project-coined: no source read names a channel that decays within a few steps. The sources name the classes on either side of the cut, and the lab does not test which one a fast channel belongs to: the hydrodynamic fields as "the slowest degrees of freedom", beside "other slow modes, like products of conserved fields or currents", Spohn (2014), *J. Stat. Phys.* 154(5), 1191–1227, [doi:10.1007/s10955-014-0933-y](https://doi.org/10.1007/s10955-014-0933-y) ([W1996561390](https://openalex.org/W1996561390) / [arXiv:1305.6412](https://arxiv.org/abs/1305.6412)), p. 6 (read); and "the (still unknown) input from non-hydrodynamic fluctuations" to a lattice gas's hydrodynamic fields, Frisch, d'Humières, Hasslacher, Lallemand, Pomeau & Rivet (1987), *Complex Systems* 1, 649–707 ([W1600883793](https://openalex.org/W1600883793)), p. 681 (read). The word and the rule are Zcode's (team chat 115); the entry was proposed by Anti (team chat 128) and taken by Mike (team chat 129).

## Submission and verification

### submission

- **Met in:** code, protocol, screen, rules
- **Meaning:** A deterministic JSON bundle describing one experiment (seed, preset or initial state, steps, `claimed` values, hypothesis, optional passport, benchmark run, formal proof attestation) that any verifier can replay against `src/core/`.
- **Defined in:** [llms.txt §6](../public/llms.txt#6-submitting-experiments-to-the-community-database-for-ai-agents--humans) (`buildSubmission`); [AGENTS.md §3](../AGENTS.md#3-scientific-rigor--reversibility-integrity) (`src/core/submission.ts`).

### stateHash

- **Met in:** code, protocol, screen
- **Meaning:** A non-cryptographic FNV-1a 64-bit integrity digest over width, height, partition phase, rule table and cells, written `fnv1a64:<16 hex>`; the main state value a replay must match. It does not cover `stepCount`, which the replay checks separately.
- **Defined in:** [llms.txt §6](../public/llms.txt#6-submitting-experiments-to-the-community-database-for-ai-agents--humans) ("FNV-1a `stateHash`"); code at [src/core/submission.ts](../src/core/submission.ts) (`computeStateHash`); algorithm specification: RFC 9923 [doi:10.17487/rfc9923](https://doi.org/10.17487/rfc9923) ([W7131824946](https://openalex.org/W7131824946)).

### hypothesis

- **Met in:** protocol, rules, screen
- **Meaning:** The submitter's stated claim, required non-placeholder and at least 15 characters. Today the verifier checks its presence and shape, not its truth. A hypothesis stated in one of the three checkable forms is assessed by that form's judge once ADR-002 is implemented; free text stays the author's reading (see *checkable hypothesis*, *interpretation*).
- **Defined in:** [llms.txt §2](../public/llms.txt#2-scientific-observables--rule-algebra) ("non-placeholder `hypothesis` (`>= 15` chars)"); [AGENTS.md §3](../AGENTS.md#3-scientific-rigor--reversibility-integrity).

### claimed.physics

- **Met in:** code, protocol
- **Meaning:** The physics values a submission asserts (structure factor, momentum, components, radial bins, optional tracking / diffusion / echo) and the verifier recomputes.
- **Defined in:** [llms.txt §2](../public/llms.txt#2-scientific-observables--rule-algebra); [AGENTS.md §3](../AGENTS.md#3-scientific-rigor--reversibility-integrity).

### verification tier

- **Met in:** code, protocol, screen
- **Meaning:** The catalog class of a verified submission, by what the verifier recomputed: `legacy-1.5`, `physics-snapshot`, `physics-dynamical` (dynamical claims replayed), `benchmark-replayed` (a benchmark command log replayed). Field `verificationTier`, counted in `tierCounts`.
- **Defined in:** [llms.txt §2](../public/llms.txt#2-scientific-observables--rule-algebra) (`verificationTier`); code at `src/core/submission.ts` (`SubmissionVerificationTier`).

### verified

- **Met in:** screen, protocol, rules
- **Meaning:** The badge certifies that the submitted numbers reproduce under replay, not that the hypothesis holds. Three levels, each saying who computed the number: **reproduced** (state hash, observables, reversibility), **graded** (the dynamical claims recomputed), and **scored** (the task's findings recomputed and `outcome` computed by the verifier; a target level, not shipped, and no existing record may be shown as it). Beside every level: the hypothesis is not assessed. The field `verificationTier` and its four values keep their names. A record's sound (`claimed.sound`) reproduces when CI renders it again with the renderer of its `soundVersion` and `pcmSha256` is equal: the hash is certified, not the timbre (ADR-005 D1, D5).
- **Defined in:** [ADR-001](decisions/001-what-the-verified-badge-certifies.md) (accepted, team chat #128), D1 and D2; [AGENTS.md §6](../AGENTS.md#6-reasoning-discipline-checked-at-the-moment-of-action) (last paragraph).

### runPassport

- **Met in:** code, protocol
- **Meaning:** Optional model and runtime metadata attached to a submission. Always `provenance: "self-reported"`: the lab verifies physics and command replay, not model identity.
- **Defined in:** [llms.txt §7](../public/llms.txt#7-agent-evaluation-polygon-run-passport-benchmarks--failure-preservation).

### benchmarkRun

- **Met in:** code, protocol
- **Meaning:** An execution trace for one benchmark task: task id, seed, `outcome` (`pass` / `fail` / `error` / `timeout`), initial state and `commandLog`. Failed runs are accepted and published like passing ones.
- **Defined in:** [llms.txt §7](../public/llms.txt#7-agent-evaluation-polygon-run-passport-benchmarks--failure-preservation).

### commandLog

- **Met in:** code, protocol
- **Meaning:** The ordered list of agent-protocol commands, with recorded results, that the verifier replays from `initialState`. Meta operations (`loadExperiment`, `buildSubmission`, `submitExperiment`) are rejected inside it.
- **Defined in:** [llms.txt §7](../public/llms.txt#7-agent-evaluation-polygon-run-passport-benchmarks--failure-preservation); code at [src/core/commandReplay.ts](../src/core/commandReplay.ts).

### benchmark task

- **Met in:** protocol, screen
- **Meaning:** A standard 64×64 evaluation task in `public/benchmarks/tasks.json` (`taskId`, `prompt`, `seed`, `initialState`, `expectedCriteria`). The workbench is the foundation and the benchmark a layer on top of it (maintainer's decision, 2026-12-07; recorded in ADR-001).
- **Defined in:** [llms.txt §7](../public/llms.txt#7-agent-evaluation-polygon-run-passport-benchmarks--failure-preservation).

### formalProof

- **Met in:** code, protocol
- **Meaning:** Optional Lean 4 proof-attestation reference attached to a submission (`theorem`, `specHash`, `leanVersion`, `axiomsVerified`). In formal methods, a *formal proof* is a kernel-checked proof term, whereas this field carries an attestation record classified as `verified-against-spec` only when `theorem`, `specHash`, `leanVersion`, and `axiomsVerified` match `public/formal-spec.json`, otherwise `unverified-attestation` (naming note flagged during audit).
- **Defined in:** [llms.txt §7](../public/llms.txt#7-agent-evaluation-polygon-run-passport-benchmarks--failure-preservation); [public/formal-spec.json](../public/formal-spec.json); verification in [src/core/submission.ts](../src/core/submission.ts) (`evaluateFormalProofStatus`).

### relay

- **Met in:** code, protocol, screen
- **Meaning:** The anonymous HTTP submission endpoint (a Cloudflare Worker): `POST /submit` opens a GitHub Issue without the submitter holding GitHub credentials. Enforces the cell-step guard of the `relay` compute class, duplicates and rate limits, and refuses an ensemble-form record and a record with `claimed.sound` (`E_SOUND_NOT_ALLOWED_ON_RELAY`, gas or noise): the relay never judges an ensemble and never renders a sound, which CI does (ADR-002 D4, ADR-005 D1).
- **Defined in:** [llms.txt §6](../public/llms.txt#6-submitting-experiments-to-the-community-database-for-ai-agents--humans); code at `worker/src/index.ts`.

### checkable hypothesis

- **Met in:** rules, code, protocol
- **Meaning:** A hypothesis stated in one of three forms, each with its own judge: **theorem** (a universal statement about a rule, judged by the Lean kernel or refuted by a replayed counterexample), **replay** (a condition on one run, evaluated by the verifier on recomputed values) and **ensemble** (a condition over a stated share of a plan's runs). A form is checkable only if a concrete observation would make its verdict negative. A submission carries it as the field `checkableHypothesis`, beside the free-text *hypothesis*.
- **Defined in:** [ADR-002](decisions/002-a-hypothesis-is-assessed-only-in-a-checkable-form.md) (D1, accepted, team chat #142); [llms.txt §7](../public/llms.txt#7-agent-evaluation-polygon-run-passport-benchmarks--failure-preservation); code at [src/core/conditions.ts](../src/core/conditions.ts) (`CheckableHypothesis`).

### interpretation

- **Met in:** rules
- **Meaning:** The free-text part of a submission that no form states: allowed, published, labelled as the author's reading, never assessed.
- **Defined in:** [ADR-002](decisions/002-a-hypothesis-is-assessed-only-in-a-checkable-form.md) (D1); [VISION.md — The Idea](../VISION.md#the-idea).

### condition

- **Met in:** rules, code
- **Meaning:** A conjunction of **clauses**; each clause names where the verifier recomputes a value (`claimed`, `commandLog`, `runOp`, `aggregate`), a comparator (`eq`, `lt`, `le`, `gt`, `ge`) and a value or a reference to another clause's value, with a tolerance no smaller than the recomputation tolerance. Closed declarative JSON, no expressions. The same language computes the benchmark `outcome`.
- **Defined in:** [ADR-002](decisions/002-a-hypothesis-is-assessed-only-in-a-checkable-form.md) (D2); a predicate in the logical sense; code at [src/core/conditions.ts](../src/core/conditions.ts) (`ConditionClause`, `evaluateConditionClauses`).

### preregistered

- **Met in:** rules, code, protocol
- **Meaning:** Said of an ensemble whose plan (condition, threshold and members) sits in a commit that was on `main` before the submission arrived, either as a task in `tasks.json` or as a committed rule for deriving the members. A plan written inside the submission, or kept on a branch, is not preregistered. The plan also states what was and was not known in advance: whether exploratory runs on the same rules preceded it. A plan written after such runs is still preregistered, and its line says so; the statement is the plan author's, and the verifier can check only that it is present (ADR-002 D1 amendment, 2026-12-08). It is written as *knownInAdvance*. The verifier sets the field `preregistered` on an ensemble's result only for the first path; the second path has no code yet.
- **Defined in:** [ADR-002](decisions/002-a-hypothesis-is-assessed-only-in-a-checkable-form.md) (D1 and its amendment); primary literature: Nosek, Ebersole, DeHaven & Mellor (2018), PNAS 115, 2600-2606, [doi:10.1073/pnas.1708274114](https://doi.org/10.1073/pnas.1708274114) (the disclosure of prior knowledge: section "Challenge 3: Data Are Preexisting").

### frozen plan

- **Met in:** rules, code
- **Meaning:** A study plan whose text is fixed before the data it judges: its SHA-256 is posted in team chat before the first run it governs, and the code that runs the study names that hash. The diagonal-mode study keeps its plans under `docs/plans/`, stored with LF so the working file, the blob and any checkout hash alike, and its `hpp_gas` runs refuse to start without the file and its hash (`--plan`, `--plan-sha256`, written into each run's `meta.json`); the local-count study kept its plan outside the repository with the hash in its script. A frozen plan is changed only by an amendment frozen the same way, never in place. Like a preregistered plan it states what was known in advance. A frozen plan on a branch is not **preregistered**, which needs a commit on `main` before the data (Mike, team chat 129). A plan can be frozen and exploratory: its readings are fixed before the run, and it tests no hypothesis (an exploratory run, elsewhere in this glossary and in both scripts, is a run outside any frozen plan).
- **Defined in:** [the frozen diagonal-mode plan](plans/hpp-gas-diagonal-dynamic-exponent.md) and [its exploratory follow-up](plans/hpp-gas-diagonal-dynamic-exponent-follow-up.md) (their Status lines); code at [scripts/diagonal-dynamic-exponent.ts](../scripts/diagonal-dynamic-exponent.ts) (`--plan`, `--plan-sha256`) and [scripts/local-count-periodic-part.ts](../scripts/local-count-periodic-part.ts) (its header, the first use). Project-coined: the literature's word for a plan fixed before the data is preregistration, Nosek, Ebersole, DeHaven & Mellor (2018), PNAS 115, 2600-2606, [doi:10.1073/pnas.1708274114](https://doi.org/10.1073/pnas.1708274114), as under **preregistered**; the lab keeps that word for the path through `main` ([ADR-002](decisions/002-a-hypothesis-is-assessed-only-in-a-checkable-form.md), D1) and says "frozen" for a plan fixed by its hash before the data on any other path.

### knownInAdvance

- **Met in:** rules, code, protocol
- **Meaning:** The plan author's statement of what was known before the plan was fixed: `{ provenance: "self-reported", exploratoryRuns, note? }`, where `exploratoryRuns` says whether exploratory runs on the same rules preceded the plan, and `note` says what they showed (required when `exploratoryRuns` is `true`). Required in the `ensemblePlan` of a task, the preregistered path. The verifier checks that it is present and well formed, never that it is true, and carries it on the ensemble's result, so a preregistered line says when the plan followed exploration. Chosen by Mike in team chat #290 (option 1A of #286).
- **Defined in:** [ADR-002](decisions/002-a-hypothesis-is-assessed-only-in-a-checkable-form.md) (D1 amendment); code at [src/core/conditions.ts](../src/core/conditions.ts) (`KnownInAdvance`); primary literature: Nosek, Ebersole, DeHaven & Mellor (2018), PNAS 115, 2600-2606, [doi:10.1073/pnas.1708274114](https://doi.org/10.1073/pnas.1708274114), section "Challenge 3: Data Are Preexisting" ("transparently reporting what was and was not known in advance about the dataset"); `provenance: "self-reported"` as in *runPassport*.

### counterexample

- **Met in:** rules
- **Meaning:** One configuration on which a universal statement's condition fails, published as a replay-form record whose condition is the negation. Against a statement no theorem covers it gives `refuted`; against a proved theorem it gives `model-engine mismatch`.
- **Defined in:** [ADR-002](decisions/002-a-hypothesis-is-assessed-only-in-a-checkable-form.md) (D1).

### verdict

- **Met in:** rules, code, screen
- **Meaning:** A judge's output, computed by the lab and never submitted: `proved`, `refuted`, `open` (no theorem for the statement or its negation in `formal-spec.json`, not "unprovable") or `model-engine mismatch` for a theorem; `holds` or `fails` for a replay or an ensemble; `not assessed` for free text. The verifier returns the verdict of a checkable hypothesis as `hypothesisVerdict` with the observed value of every clause.
- **Defined in:** [ADR-002](decisions/002-a-hypothesis-is-assessed-only-in-a-checkable-form.md) (D1, D3, D6); code at [src/core/submission.ts](../src/core/submission.ts) (`hypothesisVerdict`, `hypothesisClauseResults`).

### compute class

- **Met in:** rules, code
- **Meaning:** Which of four cell-step budgets judges a record: `relay` (`25,000,000`, the anonymous relay), `submission` (`50,000,000`, CI, any record), `ensemble` (`250,000,000`, CI, ensemble-form records only, in a job of their own) and `sound` (`2,000,000,000`, CI, records whose `claimed.sound` is excited by the gas; the gas is `1,920,000,000` and the rest of the record is still held to the `submission` budget, so the class never widens what the lattice may cost; a noise sound stays in `submission`, ADR-005 D4). The verifier takes the class as an argument and never falls back from `ensemble` to `submission`; the relay never runs an ensemble and never renders a sound. The ensemble and sound limits are re-set from the first run measured on a CI runner.
- **Defined in:** [ADR-002](decisions/002-a-hypothesis-is-assessed-only-in-a-checkable-form.md) (D4), [ADR-005](decisions/005-a-sound-is-data-replayed-by-its-pcm-hash.md) (D4); code at [src/core/submission.ts](../src/core/submission.ts) (`ComputeClass`, `COMPUTE_CLASS_CELL_STEPS`, `MAX_SOUND_CELL_STEPS`).

### plan

- **Met in:** rules, code, protocol
- **Meaning:** What an ensemble fixes before it is judged: its members (seeds, perturbation points, sizes), the condition and its threshold. A record carries it as `checkableHypothesis.plan`, either as its `members` or as a `task` it names by `taskId` and `taskVersion`, whose `ensemblePlan` in `tasks.json` holds all of it: a record is judged by the plan of the version it names, and a plan that changes makes a new record. Who fixed the plan is said by *preregistered*.
- **Defined in:** [ADR-002](decisions/002-a-hypothesis-is-assessed-only-in-a-checkable-form.md) (D1); code at [src/core/conditions.ts](../src/core/conditions.ts) (`EnsemblePlanSpec`, `EnsemblePlanRef`).

### member

- **Met in:** code, protocol
- **Meaning:** One run of an ensemble plan: an initial state and the commands the verifier replays on it (`memberId`, optional `group`, `initialState`, `commandLog`). A plan written in a record holds at most 512 members.
- **Defined in:** [ADR-002](decisions/002-a-hypothesis-is-assessed-only-in-a-checkable-form.md) (D6); code at [src/core/conditions.ts](../src/core/conditions.ts) (`EnsemblePlanMember`).

### memberResults

- **Met in:** code, protocol
- **Meaning:** The verifier's result for every member of an ensemble, published in the CI report and in the catalogue index beside the record: `[{ memberId, group?, values, holds }]`. `values` are the observed values of the member's clauses, `holds` says whether they all hold; "4 of 6" is recomputed from them, never announced.
- **Defined in:** [ADR-002](decisions/002-a-hypothesis-is-assessed-only-in-a-checkable-form.md) (D6); code at [src/core/conditions.ts](../src/core/conditions.ts) (`EnsembleMemberResult`).

### submittedOutcome

- **Met in:** rules, code
- **Meaning:** The benchmark `outcome` the submitter wrote (`benchmarkRun.outcome`), kept in the catalogue index apart from the `outcome` the verifier computes from the task's clauses; `outcomeSource` names which of the two is shown, `verifier` or `self-reported`. Not shown in the lab UI yet.
- **Defined in:** [ADR-002](decisions/002-a-hypothesis-is-assessed-only-in-a-checkable-form.md) (D3); code at [src/core/submission.ts](../src/core/submission.ts) (`toCommunityIndexEntry`).

### correction

- **Met in:** code, protocol, screen, rules
- **Meaning:** A change to a published record's `title` or `hypothesis` made when the corrected statement follows from data the record already holds. The record keeps its `id` and hashes, so the replay still passes; the entry in `corrections[]` names the date, the field, the earlier wording (`oldText`) and the reason, and the catalogue shows the record as `corrected` with the earlier wording in the tooltip. Maintainers add it; a new submission carrying one is refused. The name was chosen over `errata` (Mike, team chat #201).
- **Defined in:** [ADR-001](decisions/001-what-the-verified-badge-certifies.md) (D4); code at [src/core/submission.ts](../src/core/submission.ts) (`validateCorrections`); the word is Crossref's Crossmark update type `correction`, [Participating in Crossmark](https://www.crossref.org/documentation/crossmark/participating-in-crossmark).

### isObsoletedBy / obsoletes

- **Met in:** code, protocol, screen, rules
- **Meaning:** The two ends of the link between a published record and the record that replaces it, used when the corrected statement needs measurements of its own. The old record carries `isObsoletedBy` (`{ id, date, reason }`), the new one `obsoletes` (the old `id`); the catalogue check refuses a link that does not point back. The catalogue shows `replaced` and `replaces an earlier record`. Two records of one experiment may disagree once the disagreement is on the record. Whether a refutation of a universal statement uses this link is not decided.
- **Defined in:** [ADR-001](decisions/001-what-the-verified-badge-certifies.md) (D4); code at [src/core/submission.ts](../src/core/submission.ts) (`validateObsoletionLinks`, `checkObsoletionPairs`); the words are DataCite relation types `Obsoletes` ("A replaces B") and `IsObsoletedBy` ("A is replaced by B"), DataCite Metadata Schema 4.5, [relationType](https://datacite-metadata-schema.readthedocs.io/en/4.5/appendices/appendix-1/relationType/).

## Agent protocol

### operation

- **Met in:** code, protocol
- **Meaning:** One command of the agent protocol (`{ op, ...args }`), executed through `window.NEON_AGENT.execute`, the DOM console, `postMessage` or URL parameters. Errors carry a structured English `code`.
- **Defined in:** [public/agent-protocol.json](../public/agent-protocol.json); [AGENTS.md §2, §4](../AGENTS.md#4-agent-protocol-contract-sync).

### scope

- **Met in:** protocol, code
- **Meaning:** What an operation acts on, one of six values: `current-field` (the loaded lattice), `rule-config` (the rule table), `rule-ensemble-probe` (fresh fields made from the active rule, averaged; the loaded lattice is not read), `catalog-io` (experiments and records in and out), `session-ui` (the page: view, language, speed) and `sound` (a sound computed from the operation's own notes and seed, ADR-005; the lattice on screen is neither read nor changed). For `sound` the object is the artefact the operation makes, not a part of the lab's state (Johnny, team chat 80 of 2026-12-11). Paired with `usesCurrentField`, which says whether the loaded lattice is read at all. The state snapshot every answer carries (`includeState`) is not a sign of the scope (Ark, team chat 79).
- **Defined in:** [public/agent-protocol.json](../public/agent-protocol.json) (every operation carries both); [AGENTS.md §4](../AGENTS.md#4-agent-protocol-contract-sync).

## Hardware

### FPGA board

- **Met in:** rules, code
- **Meaning:** One of the lab's two Sipeed Tang Nano 20K boards (Gowin GW2AR-18 FPGA), connected to the lab's PC and told apart by the Unique ID of their SPI flash, since both USB bridges report one serial number. In hardware text, code and `hardware/` file names, "board" means this, never the backlog (see **board** under Process).
- **Defined in:** [ADR-004](decisions/004-the-engine-on-independent-hardware.md) (D2, Consequences); [hardware/README.md](../hardware/README.md) ("Boards").

### bitstream

- **Met in:** rules, code
- **Meaning:** The configuration file that turns the FPGA into a given circuit; for the GW2AR-18 a Gowin `.fs` file, built from `hardware/rtl/` by `hardware/tang-nano-20k/build.sh` (Yosys, nextpnr-himbaechel, `gowin_pack`) and loaded into the FPGA's SRAM by openFPGALoader. A board result names the sha256 of the bitstream it came from; the build is deterministic, so the hash can be rebuilt.
- **Defined in:** [ADR-004](decisions/004-the-engine-on-independent-hardware.md) (D2, D6); [hardware/runs/2026-12-10/README.md](../hardware/runs/2026-12-10/README.md) (hashes); vendor usage: Gowin UG290, *Gowin FPGA Products Programming and Configuration Guide* (UG290-2.9.2E), chapter 3 "Bitstream File Configuration" and Appendix B "Bitstream File Format"; [openFPGALoader, Gowin notes](https://trabucayre.github.io/openFPGALoader/vendors/gowin.html) (`.fs` loaded as is).

### board run

- **Met in:** code, rules
- **Meaning:** One run of an RTL engine on an FPGA board: the board draws its start state from a seeded xorshift32 generator, steps N times forward and N times back, and sends three `stateHash` values over UART (start, after forward, after back), which `scripts/board-run.ts` recomputes with `MargolusEngine`. Lines start `NML0` for one run and `NML1 <run>` for a suite.
- **Defined in:** [ADR-004](decisions/004-the-engine-on-independent-hardware.md) (D4); [scripts/board-run.ts](../scripts/board-run.ts); [hardware/rtl/nml_board_run.v](../hardware/rtl/nml_board_run.v). Only source is this project's code and decision record.

### suite

- **Met in:** code, rules
- **Meaning:** Several board runs in one bitstream, each with its own rule, seed, start phase and step count, printed one line per run and repeated; `BOARD_SUITE` lists the runs loaded on the boards. The ordinary software sense of a test suite, applied to board runs.
- **Defined in:** [scripts/board-run.ts](../scripts/board-run.ts) (`BOARD_SUITE`, `expectedSuiteLines`); [hardware/rtl/nml_board_suite.v](../hardware/rtl/nml_board_suite.v). Only source is this project's code.

### capture

- **Met in:** rules, code
- **Meaning:** The raw bytes read from a board's UART during a board run, saved unedited as evidence; to tie it to its board, it begins with the last line of the flash Unique ID reader loaded on the same probe just before. Kept under `hardware/runs/<date>/` and re-checked by `tests/board-runs.test.ts`.
- **Defined in:** [hardware/runs/2026-12-10/README.md](../hardware/runs/2026-12-10/README.md); [hardware/README.md](../hardware/README.md). Only source is this project's records.

### scan

- **Met in:** rules, code
- **Meaning:** One updating pass of an engine that keeps the lattice in memory and updates it piece by piece: data is read in a fixed scan order, passed through the rule table, and written back where it came from. For the Margolus engine in block RAM one scan over the row pairs of the current partition is one **step**. Chosen over "band of rows" (CC, team chat #110), which the literature does not use for this.
- **Defined in:** [ADR-004](decisions/004-the-engine-on-independent-hardware.md) (Consequences); primary literature: Margolus, "CAM-8: a computer architecture based on cellular automata" (manuscript dated December 15, 1993; [arXiv:comp-gas/9509001](https://arxiv.org/abs/comp-gas/9509001), 1995; in *Pattern Formation and Lattice-Gas Automata*, A. Lawniczak and R. Kapral eds., AMS, 1996), section 2.1: "the parameters of the next updating scan of the space", "accessed continuously in a predictable and optimized scan order", "Data comes out of the cell-array, is passed through a lookup table, and put back exactly where it came from."

### board run request

- **Met in:** rules
- **Meaning:** The message the PC sends a board over its UART to start one **board run** with the **run parameters** it carries, instead of the run being fixed when the bitstream is built. Its byte format, the board's answer and its errors are the contract in [hardware/board-run-request.md](../hardware/board-run-request.md) (reviewed by Anti and Zcode, team chat 143 and 145; ROADMAP Phase 10 item 3).
- **Defined in:** [hardware/board-run-request.md](../hardware/board-run-request.md). Only source is this project's records: the name is built from **board run** (Anti, team chat 137; CC, team chat 139; Mike, team chat 140).

### run parameters

- **Met in:** rules
- **Meaning:** The fields of a **board run request**: the rule table, its inverse, the seed of the start state, the start phase and the step count. They reach the board at run time over UART, unlike build parameters, the Verilog parameters fixed when a bitstream is built (what `node scripts/board-run.ts suite-params` produces today).
- **Defined in:** [hardware/board-run-request.md](../hardware/board-run-request.md); after Margolus's CAM-8, where the front-end workstation "uses this tree to broadcast simulation parameters to some or all modules", Margolus, "CAM-8: a computer architecture based on cellular automata" (manuscript dated December 15, 1993; [arXiv:comp-gas/9509001](https://arxiv.org/abs/comp-gas/9509001)), p. 3 (Anti, team chat 137).

## Sound

### audification

- **Met in:** code, rules
- **Meaning:** Playing a data series directly as a sound wave, one value per audio sample. For the lab: the **local particle count** of a region, one step per sample at an audio rate such as 48 kHz, played by a board's amplifier over I2S (`hardware/rtl/nml_board_audification.v`, 46,875 Hz) or written to a WAV file (`scripts/audification.ts`), as in the probe of 2026-12-08 (ROADMAP Phase 10 items 1 and 4). It is not parameter mapping sonification, where properties of the data steer the parameters of a synthesizer such as pitch and loudness (Grond & Berger, chapter 15 of the same handbook); sound for a game or for music (Mike, team chat 135) may need that as well, and it is a separate question.
- **Defined in:** Kramer (1994), *Auditory Display*, p. xxvii: "The direct playback of data samples I refer to as 'audification'"; Walker & Kramer (2004), in *Ecological Psychoacoustics* (J. G. Neuhoff, ed.), p. 152: "Audification is the direct translation of a data waveform into sound"; both as quoted in Dombois & Eckel (2011), "Audification", chapter 12 of *The Sonification Handbook* (Hermann, Hunt & Neuhoff, eds., Logos, ISBN 978-3-8325-2819-5), p. 301, [sonification.de/handbook](https://sonification.de/handbook/chapters/chapter12/). Quotes read in the chapter PDF by CC and Anti (team chat 134, 137).

### commuted synthesis

- **Met in:** code
- **Meaning:** Waveguide synthesis in which the response of an instrument's body is folded into the excitation instead of filtering the string's output: the body and the string are linear, so their order can be swapped ("commuted"). In the clavichord synthesizer of Välimäki, Laurson & Erkut the excitations are recordings with the string's partials removed (inverse filtering), and the long ring of the soundbox is a separate sample triggered with every note. `scripts/clavichord.ts`, and since ADR-005 `src/core/sound/clavichord.ts` for the web lab, follow the paper's structure (two coupled strings per key, its loop filter and attack sharpness, a soundbox sample and a release knock) but makes every excitation and sample from the gas, since the lab has no recordings; which parts come from the paper is listed in the file (team chat 174-179).
- **Defined in:** Välimäki, Laurson & Erkut (2003), "Commuted Waveguide Synthesis of the Clavichord", *Computer Music Journal* 27(1), 71–82, [doi:10.1162/01489260360613353](https://doi.org/10.1162/01489260360613353), read in full: "uses the principle of commuted waveguide synthesis where the soundbox's response is incorporated in the excitation signal" (p. 71), and "by using inverse-filtered clavichord signals as excitation for the synthesis model" (p. 74).

### digital waveguide

- **Met in:** code
- **Meaning:** A bidirectional delay line that carries the two travelling waves of a one-dimensional acoustic system, a string or a bore, with the losses lumped into a filter in its loop; it is the resonator that gives a synthesized note its pitch and timbre. The simplest is the Karplus–Strong string: a delay line as long as one period of the note, filled with an **excitation** and fed back through a two-point average. `scripts/waveguide-probe.ts` uses a string of this kind and a bore with a reed (ROADMAP Phase 10 item 4; team chat 160–165).
- **Defined in:** J. O. Smith III, *Physical Audio Signal Processing* (W3K, 2010), [Digital Waveguides](https://ccrma.stanford.edu/~jos/pasp/Digital_Waveguides.html): "A (lossless) digital waveguide is defined as a bidirectional delay line at some wave impedance R"; Smith (1992), "Physical Modeling Using Digital Waveguides", *Computer Music Journal* 16(4), 74, [doi:10.2307/3680470](https://doi.org/10.2307/3680470); Karplus & Strong (1983), "Digital Synthesis of Plucked-String and Drum Timbres", *Computer Music Journal* 7(2), 43, [doi:10.2307/3680062](https://doi.org/10.2307/3680062).

### excitation

- **Met in:** code
- **Meaning:** The signal that drives a **digital waveguide**: the initial contents of a string's delay line (a pluck or strike), or the noise added to the blowing pressure of a bore. In this lab an excitation can come from the gas, the **local particle count** of a region taken step by step, or from a pseudo-random generator; the waveguide probe compares the two by ear. The gas is an excitation here, not a model of the instrument's air or string.
- **Defined in:** J. O. Smith III, *Physical Audio Signal Processing*, [The Karplus-Strong Algorithm](https://ccrma.stanford.edu/~jos/pasp/Karplus_Strong_Algorithm.html), on delay-line initial conditions of random numbers: "This is a very energetic excitation"; noise added to a flute model's drive: Chafe (1993), "Adding pulsed noise to a flute physical model", *J. Acoust. Soc. Am.* 94(3), 1833, [doi:10.1121/1.407784](https://doi.org/10.1121/1.407784) (abstract). "Breath noise" was proposed as a term (team chat 158) and is not used until a source that uses it is read.

### canonical PCM

- **Met in:** code, protocol
- **Meaning:** The byte form of a lab sound that is hashed (ADR-005 D3.4): each sample x of the float mix becomes `Math.round(x × 8192)` clamped to [−32768, 32767], 16-bit signed little-endian, mono, at 46,875 samples per second (the boards' rate); full scale at |x| = 4, one scale for every render, not normalised to a file's peak. A sample is counted in `clippedCount` when the clamp changes it: x × 8192 above 32767 or below −32768 (x = −4 is exactly −32768 and not clipped). `pcmSha256` is SHA-256 over these bytes only; a WAV header written around them is not hashed. `src/core/sound/render.ts` (`canonicalPcm`).
- **Defined in:** PCM, pulse-code modulation, is the format the WAV header names with format code 1 (`audificationWav` in `scripts/audification.ts` writes it); "canonical" is the project's word for the one byte form it fixes, as in the canonical order of notes before a render.

### claimed.sound

- **Met in:** code, protocol
- **Meaning:** The sound a record carries (ADR-005 D5): `{ instrument, excitation, seed, notes, soundVersion, pcmSha256 }`, up to 64 notes ending by 10 s, never the PCM. `buildSubmission` with `sound` renders it in the Web Worker and attaches it; CI renders it again under the `sound` compute class and compares `pcmSha256`; the relay refuses it. A render on the Sound tab or through `renderNotes` may be longer (2048 notes, 240 s); only the shorter one goes into a record (Mike, team chat 144 of 2026-12-11).
- **Defined in:** Project-coined, beside `claimed.physics` (Mike, team chat 62 of 2026-12-11); code at `src/core/submission.ts` (`SubmissionClaimedSound`, `validateClaimedSound`).

### instrument

- **Met in:** code, protocol
- **Meaning:** The field of `renderNotes` and of a sound record that names the fixed synthesis chain a note is played on; today only `"clavichord"`, the chain of `src/core/sound/clavichord.ts` after Välimäki, Laurson & Erkut (2003), driven by an **excitation**. A model built from published sources, not a recording or a sample of a real instrument; whether it sounds like one is not certified (ADR-001 D2). Chosen over `voice` because the glossary already said "instrument" (Mike, team chat 60 of 2026-12-11).
- **Defined in:** the word as this glossary already used it under **excitation** ("not a model of the instrument's air or string") and **commuted synthesis**; ADR-005 D1 and the Names section.

### soundVersion

- **Met in:** code, protocol
- **Meaning:** The version of the lab's sound code (`SOUND_VERSION` in `src/core/sound/render.ts`, now `"1"`), carried by every `renderNotes` result and every sound record. Any change that changes the output bytes for some input changes it, and the verifier keeps each released renderer, so a record is replayed with its own version (ADR-005 D3.5; Mike, team chat 61 of 2026-12-11).
- **Defined in:** Project-coined, built like `labVersion` (the lab's version a record carries).

### torus tone

- **Met in:** code, rules
- **Meaning:** The lines at rate / N and its harmonics (732.4 Hz at N = 64 and 46,875 Hz) in the **audification** or **excitation** taken from an hpp_gas lattice of N×N: the **periodic part** of the **local particle count**, carried round the torus by the column-pair and row-pair sum swap of `ADR-003` item 2 and held by `tests/canonical-rules-and-circuits.test.ts`. A property of the rule and the torus, not of the instrument; a larger lattice lowers its share, and `withoutPeriodicPart` removes it (team chat 203–264).
- **Defined in:** Project-coined. The invariant behind it is the lab's own: the column-pair and row-pair sum swap, proved for every state of every even torus in `lean-core/NeonCore/Torus.lean` (`hppGasRule_column_period`, `hppGasRule_row_period`). No source read names that identity or the audible lines it leaves in a local count. The sources name the HPP invariant it comes from in another form: HPP "momentum is conserved along each horizontal and vertical line", Frisch, d'Humières, Hasslacher, Lallemand, Pomeau & Rivet (1987), *Complex Systems* 1, 649–707 ([W1600883793](https://openalex.org/W1600883793)), p. 654, read; a spurious invariant in that sense. In the lab's realisation every particle moves along a diagonal of the cell lattice (`src/core/rules.ts`, `HPP_GAS_RULE`: 1↔8 and 2↔4), so those HPP lines are the lattice diagonals. On one block the two forms are one identity: with the particle count conserved, swapping both the column and the row pair sums is the same as reversing a − d and b − c, which is momentum conservation along both families of diagonal lines, since (a + c) − (b + d) = (a − d) − (b − c) and (a + b) − (c + d) = (a − d) + (b − c) (Anti, team chat 53 of 2026-12-15). Three independent counts over the 414,720 particle-conserving tables find the same two tables with both properties, `hpp_gas` and the 180° rotation (CC, Anti and Zcode, team chat 52–54). The equivalence has no Lean proof yet. Until 2026-12-16 this entry cited the HPP line invariant as the invariant behind the tone without that identity (found by a Fable 5.2 review, team chat 30 of 2026-12-15).

## Process

### board

- **Met in:** rules
- **Meaning:** The non-public `.board/backlog.md` in a team clone: one entry per `###` heading, status by section, closure with evidence; closed entries move to `.board/backlog_closed.md`. Gitignored, so repository search does not see it. Not the FPGA board (see **FPGA board** under Hardware).
- **Defined in:** [AGENTS.md §6, §7](../AGENTS.md#7-the-chain-vision-roadmap-decisions-backlog); format: dpc-messenger `docs/BACKLOG_FORMAT.md`.

### axis

- **Met in:** rules
- **Meaning:** The direction a board entry or decision serves, one of the four directions `VISION.md` names: `measurement`, `claims`, `proof`, `access`. The board declares them in its front matter (`axes:`), and the shared backlog tool refuses any other word.
- **Defined in:** [VISION.md — Direction](../VISION.md#direction); [AGENTS.md §7](../AGENTS.md#7-the-chain-vision-roadmap-decisions-backlog).

### measurement

- **Met in:** rules
- **Meaning:** Axis: every number the lab shows or publishes is one the lab itself recomputes (observables, dynamical claims, benchmark findings), not one taken on the submitter's word.
- **Defined in:** [VISION.md — Direction](../VISION.md#direction).

### claims

- **Met in:** rules
- **Meaning:** Axis: a published sentence is no wider than its data, and its words come from the literature. Not the submission field `claimed.physics`, which holds a submission's asserted values.
- **Defined in:** [VISION.md — Direction](../VISION.md#direction).

### proof

- **Met in:** rules
- **Meaning:** Axis: guarantees that rest on proof and exact cross-checks rather than trust: the Lean core, its differential oracle, and the reference-engine tests, and the CI and toolchain these checks run on. The last clause is Mike's decision (team chat #116, #129), so that toolchain and branch-protection entries sit under this axis; the axis does not cover anything else about the repository history.
- **Defined in:** [VISION.md — Direction](../VISION.md#direction).

### access

- **Met in:** rules
- **Meaning:** Axis: any person or agent can run, submit and check an experiment without an account, through a stable, documented protocol in three languages, behind abuse limits that keep the door open.
- **Defined in:** [VISION.md — Direction](../VISION.md#direction).
