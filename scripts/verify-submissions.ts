import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import {
  COMPUTE_CLASS_CELL_STEPS,
  RELAXATION_DIFFUSION_SIGN_CHANGE_NOTE,
  SUBMISSION_SCHEMA_VERSION,
  type BenchmarkOutcome,
  type BenchmarkTaskConditionSpec,
  type CommunityCatalogIndex,
  type CommunityIndexEntry,
  type ClauseEvaluationResult,
  type ComputeClass,
  type EnsembleMemberResult,
  type EnsembleSummary,
  type ExperimentSubmissionV1,
  type FormalProofVerificationStatus,
  type FormalSpecReference,
  type SubmissionVerificationTier,
  checkObsoletionPairs,
  classifySubmissionVerification,
  estimateSubmissionCellSteps,
  extractSubmissionJsonFromMarkdown,
  isEnsembleFormSubmission,
  recordComputeClass,
  sanitizeCodeSpan,
  sanitizeIssueTitle,
  sanitizeMarkdownInline,
  toCommunityIndexEntry,
  verifySubmission,
} from '../src/core/submission.ts';

const ROOT_DIR = process.cwd();
const COMMUNITY_DIR = path.join(ROOT_DIR, 'public', 'experiments', 'community');
const INDEX_PATH = path.join(COMMUNITY_DIR, 'index.json');
const FORMAL_SPEC_PATH = path.join(ROOT_DIR, 'public', 'formal-spec.json');
const BENCHMARK_TASKS_PATH = path.join(ROOT_DIR, 'public', 'benchmarks', 'tasks.json');
/** Members listed in a verification report before it points to the catalogue record. */
const MAX_REPORT_MEMBERS = 50;

/** The benchmark tasks of a file, or `null` when it is not a file with a `tasks` array. */
function readBenchmarkTasksFile(filePath: string): BenchmarkTaskConditionSpec[] | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as { tasks?: unknown };
    return Array.isArray(parsed.tasks) ? (parsed.tasks as BenchmarkTaskConditionSpec[]) : null;
  } catch {
    return null;
  }
}

function loadBenchmarkTasks(): BenchmarkTaskConditionSpec[] {
  return readBenchmarkTasksFile(BENCHMARK_TASKS_PATH) ?? [];
}

function loadFormalSpecReference(): FormalSpecReference | undefined {
  if (!fs.existsSync(FORMAL_SPEC_PATH)) return undefined;
  try {
    const parsed = JSON.parse(fs.readFileSync(FORMAL_SPEC_PATH, 'utf8')) as Partial<FormalSpecReference>;
    if (
      typeof parsed.formalSpecHash === 'string' &&
      typeof parsed.leanVersion === 'string' &&
      Array.isArray(parsed.theorems)
    ) {
      return {
        formalSpecHash: parsed.formalSpecHash,
        leanVersion: parsed.leanVersion,
        theorems: parsed.theorems,
      };
    }
  } catch {
    return undefined;
  }
  return undefined;
}

interface CliArgs {
  checkAll: boolean;
  buildIndex: boolean;
  checkIndex: boolean;
  verifyIssue: boolean;
  writeCommunity: boolean;
  /** Prints the form of the issue's checkable hypothesis (`ensemble`, `replay` or `none`) and stops. */
  detectForm: boolean;
  /** `ensemble` only ever applies to an ensemble-form submission; any other form stays `submission`. */
  computeClass: ComputeClass | null;
  /**
   * A file whose `tasks` the catalogue pass judges by instead of the checkout's: on a pull request,
   * the benchmark tasks of its base branch, so that a plan is preregistered only when it was on
   * `main` before the record arrived (ADR-002 D1).
   */
  benchmarkTasksFile: string | null;
  reportFile: string | null;
  resultFile: string | null;
}

/** The relay budget is the relay's own; the verifier CLI only knows the two CI classes. */
const CLI_COMPUTE_CLASSES: readonly ComputeClass[] = ['submission', 'ensemble'];

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    checkAll: false,
    buildIndex: false,
    checkIndex: false,
    verifyIssue: false,
    writeCommunity: false,
    detectForm: false,
    computeClass: null,
    benchmarkTasksFile: null,
    reportFile: null,
    resultFile: null,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--check-all') args.checkAll = true;
    else if (token === '--build-index') args.buildIndex = true;
    else if (token === '--check-index') args.checkIndex = true;
    else if (token === '--verify-issue') args.verifyIssue = true;
    else if (token === '--write-community') args.writeCommunity = true;
    else if (token === '--detect-form') args.detectForm = true;
    else if (token === '--benchmark-tasks') {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith('--')) {
        // Without a file the checkout's own tasks would judge the catalogue: refuse rather than fall back.
        console.error('FAIL: --benchmark-tasks requires a file path.');
        process.exit(2);
      }
      args.benchmarkTasksFile = value;
      i += 1;
    }
    else if (token === '--compute-class') {
      const value = argv[i + 1] ?? '';
      if (!CLI_COMPUTE_CLASSES.includes(value as ComputeClass)) {
        console.error(`FAIL: --compute-class must be one of ${CLI_COMPUTE_CLASSES.join(', ')}.`);
        process.exit(2);
      }
      args.computeClass = value as ComputeClass;
      i += 1;
    } else if (token === '--report-file') {
      args.reportFile = argv[i + 1] ?? null;
      i += 1;
    } else if (token === '--result-file') {
      args.resultFile = argv[i + 1] ?? null;
      i += 1;
    }
  }

  if (!args.checkAll && !args.buildIndex && !args.checkIndex && !args.verifyIssue && !args.detectForm) {
    args.checkAll = true;
  }
  return args;
}

/** Prints the form of the checkable hypothesis in the issue body: `ensemble`, `replay` or `none`. */
function runDetectForm(): number {
  const rawJson = extractSubmissionJsonFromMarkdown(process.env.ISSUE_BODY ?? '');
  let form = 'none';
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson) as { checkableHypothesis?: { form?: unknown } } | null;
      const declared = parsed && typeof parsed === 'object' ? parsed.checkableHypothesis?.form : undefined;
      // A malformed payload is left to the regular job, which refuses it with the reason.
      if (declared === 'ensemble' || declared === 'replay') form = declared;
    } catch {
      form = 'none';
    }
  }
  console.log(form);
  return 0;
}

function collectAndVerifyCommunityFiles(benchmarkTasks: readonly BenchmarkTaskConditionSpec[]): {
  ok: boolean;
  entries: CommunityIndexEntry[];
  errors: string[];
} {
  if (!fs.existsSync(COMMUNITY_DIR)) {
    fs.mkdirSync(COMMUNITY_DIR, { recursive: true });
  }

  const files = fs
    .readdirSync(COMMUNITY_DIR)
    .filter((f) => f.endsWith('.json') && f !== 'index.json')
    .sort();

  const errors: string[] = [];
  const entries: CommunityIndexEntry[] = [];
  const seenIds = new Set<string>();
  const formalSpec = loadFormalSpecReference();

  for (const file of files) {
    const fullPath = path.join(COMMUNITY_DIR, file);
    let parsed: unknown;
    try {
      parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
    } catch (err) {
      errors.push(`${file}: invalid JSON (${err instanceof Error ? err.message : String(err)})`);
      continue;
    }

    const res = verifySubmission(parsed, {
      // ADR-002 D4: a published ensemble is re-verified under its own class, so the catalogue
      // never refuses a record it holds.
      computeClass: recordComputeClass(parsed),
      formalSpec,
      benchmarkTasks,
      allowCorrections: true,
    });
    if (!res.valid || !res.submission) {
      errors.push(`${file}: ${res.errors.join(' | ')}`);
      continue;
    }

    const sub = res.submission;
    const expectedFilename = `${sub.id}.json`;
    if (file !== expectedFilename) {
      errors.push(`${file}: filename must match submission id "${expectedFilename}".`);
      continue;
    }
    if (seenIds.has(sub.id)) {
      errors.push(`${file}: duplicate submission id "${sub.id}".`);
      continue;
    }
    seenIds.add(sub.id);
    entries.push(
      toCommunityIndexEntry(sub, `experiments/community/${file}`, {
        formalSpec,
        computedBenchmarkOutcome: res.computedBenchmarkOutcome,
        hypothesisVerdict: res.hypothesisVerdict,
        preregistered: res.ensemble?.preregistered,
        memberResults: res.memberResults,
        relaxationDiffusionAmplitudeChangesSign: res.relaxationDiffusionAmplitudeChangesSign,
        ...(res.ensemble
          ? {
              ensemble: {
                membersTotal: res.ensemble.membersTotal,
                ...(res.ensemble.membersHold !== undefined ? { membersHold: res.ensemble.membersHold } : {}),
              },
            }
          : {}),
      }),
    );
  }

  errors.push(...checkObsoletionPairs(entries));

  entries.sort((a, b) => {
    const tDiff = Date.parse(b.submittedAt) - Date.parse(a.submittedAt);
    if (tDiff !== 0) return tDiff;
    return a.id.localeCompare(b.id);
  });

  return { ok: errors.length === 0, entries, errors };
}

function buildCanonicalIndex(entries: CommunityIndexEntry[]): CommunityCatalogIndex {
  const tierCounts: Record<SubmissionVerificationTier, number> = {
    'legacy-1.5': 0,
    'physics-snapshot': 0,
    'physics-dynamical': 0,
    'benchmark-replayed': 0,
  };
  const outcomeCounts: Record<BenchmarkOutcome, number> = {
    pass: 0,
    fail: 0,
    error: 0,
    timeout: 0,
  };
  for (const entry of entries) {
    tierCounts[entry.verificationTier] += 1;
    if (entry.benchmarkSummary) {
      outcomeCounts[entry.benchmarkSummary.outcome] += 1;
    }
  }
  return {
    schemaVersion: SUBMISSION_SCHEMA_VERSION,
    updatedAt: entries[0]?.submittedAt ?? '1970-01-01T00:00:00.000Z',
    count: entries.length,
    tierCounts,
    outcomeCounts,
    entries,
  };
}

function writeReport(filePath: string | null, content: string): void {
  if (!filePath) return;
  fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
}

function formatSeconds(ms: number | undefined): string {
  return ms === undefined ? 'not measured' : `${(ms / 1000).toFixed(1)} s`;
}

function formatScalar(value: number | boolean | null): string {
  if (typeof value !== 'number') return String(value);
  return Number.isInteger(value) ? String(value) : value.toPrecision(6);
}

function formatMemberRow(member: EnsembleMemberResult): string {
  const values = Object.entries(member.values)
    .map(([key, value]) => `${sanitizeCodeSpan(key)}=${formatScalar(value)}`)
    .join(', ');
  // A member no clause of which judges carries no verdict
  const holds = member.holds === undefined ? 'no clause judges' : String(member.holds);
  return `| \`${sanitizeCodeSpan(member.memberId)}\` | ${member.group ? `\`${sanitizeCodeSpan(member.group)}\`` : ''} | ${values} | ${holds} |`;
}

/**
 * The ADR-002 D6 line of a record: the form, its judge's verdict and what each clause observed
 * (D1: a verdict of the ensemble form comes with the observed share).
 */
function formatHypothesisVerdictRow(
  hypothesisVerdict: 'holds' | 'fails' | 'not-assessed' | undefined,
  hypothesisForm: 'replay' | 'ensemble' | undefined,
  ensemble: EnsembleSummary | undefined,
  clauseResults: readonly ClauseEvaluationResult[] | undefined,
): string {
  if (hypothesisVerdict !== 'holds' && hypothesisVerdict !== 'fails') {
    return '| Hypothesis | not assessed: the numbers reproduce; whether the hypothesis holds is not checked (ADR-001) |';
  }
  const observed = (clauseResults ?? []).map((clause, index) => {
    if (clause.observed === undefined) return null;
    const base = `${sanitizeCodeSpan(clause.id ?? `clause[${index}]`)}=${formatScalar(clause.observed)}`;
    return clause.tolerance !== undefined && clause.tolerance > 0
      ? `${base} (±${formatScalar(clause.tolerance)})`
      : base;
  });
  const observedText = observed.some((entry) => entry !== null) ? `; observed ${observed.filter((entry) => entry !== null).join(', ')}` : '';
  if (hypothesisForm === 'ensemble') {
    // A preregistered plan says whether exploratory runs preceded it (ADR-002 D1 amendment).
    const known = ensemble?.knownInAdvance;
    const registration = !ensemble?.preregistered
      ? 'not preregistered'
      : known === undefined
        ? 'preregistered'
        : known.exploratoryRuns
          ? 'preregistered after exploratory runs on the same rules (self-reported)'
          : 'preregistered, no exploratory runs declared (self-reported)';
    // The share is published only where a member clause judges the members (ADR-002 D1)
    const members =
      ensemble?.membersHold !== undefined
        ? `${ensemble.membersHold} of ${ensemble.membersTotal} members`
        : `${ensemble?.membersTotal ?? 0} members, none judged by a clause`;
    return `| Hypothesis Verdict | \`ensemble: ${hypothesisVerdict}\`, ${members}, ${registration}${observedText} (computed by the verifier: every member was run and the plan's clauses evaluated over them, ADR-002) |`;
  }
  return `| Hypothesis Verdict | \`replay: ${hypothesisVerdict}\` (evaluated from \`checkableHypothesis\` replay clauses)${observedText} |`;
}

function writeJsonFile(filePath: string | null, payload: unknown): void {
  if (!filePath) return;
  fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

/**
 * ADR-001 D4: a published record is corrected or replaced, never rewritten under its id. Says
 * whether the id of a verified record is already in the catalogue, and whether what is published
 * is that record. Compared by content: a checkout with CRLF line endings carries the same record.
 */
function describePublishedRecord(id: string, canonicalJson: string): { path: string; same: boolean } | undefined {
  const file = path.join(COMMUNITY_DIR, `${id}.json`);
  if (!fs.existsSync(file)) return undefined;
  return {
    path: `public/experiments/community/${id}.json`,
    same: fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') === canonicalJson,
  };
}

function runVerifyIssue(args: CliArgs): number {
  const issueBody = process.env.ISSUE_BODY ?? '';
  const issueAuthor = process.env.ISSUE_AUTHOR ?? '';
  const rawJson = extractSubmissionJsonFromMarkdown(issueBody);
  const formalSpec = loadFormalSpecReference();
  const benchmarkTasks = loadBenchmarkTasks();

  let valid = false;
  let errors: string[] = [];
  let submission: ExperimentSubmissionV1 | undefined;
  let formalProofStatus: FormalProofVerificationStatus | undefined;
  let computedBenchmarkOutcome: BenchmarkOutcome | undefined;
  let hypothesisVerdict: 'holds' | 'fails' | 'not-assessed' | undefined;
  let hypothesisForm: 'replay' | 'ensemble' | undefined;
  let hypothesisClauseResults: ClauseEvaluationResult[] | undefined;
  let preregistered: boolean | undefined;
  let memberResults: EnsembleMemberResult[] | undefined;
  let ensemble: EnsembleSummary | undefined;
  let relaxationDiffusionAmplitudeChangesSign: boolean | undefined;
  let computeClass: ComputeClass = 'submission';
  let estimatedCellSteps: number | undefined;
  let elapsedMs: number | undefined;

  if (!rawJson) {
    errors = [
      'Could not find a `neon-margolus-submission` JSON payload in the issue body.',
    ];
  } else {
    const startedAt = Date.now();
    try {
      const parsed: unknown = JSON.parse(rawJson);
      // ADR-002 D4: an ensemble runs under the ensemble class, any other submission under the
      // submission class; `--compute-class ensemble` cannot widen the budget of another form.
      // ADR-005 D4: a record with claimed.sound runs under the sound class in the submission job.
      const isEnsemble = isEnsembleFormSubmission(parsed);
      if (isEnsemble) hypothesisForm = 'ensemble';
      computeClass = isEnsemble
        ? args.computeClass === 'submission'
          ? 'submission'
          : 'ensemble'
        : recordComputeClass(parsed);
      const budget = COMPUTE_CLASS_CELL_STEPS[computeClass];
      estimatedCellSteps = estimateSubmissionCellSteps(parsed, { benchmarkTasks }) ?? undefined;
      if (estimatedCellSteps !== undefined && estimatedCellSteps > budget) {
        errors = [
          `Estimated CI verification work (${estimatedCellSteps} cell-steps) exceeds compute budget (${budget} cell-steps, class "${computeClass}").`,
        ];
      } else {
        const res = verifySubmission(parsed, {
          requireHypothesis: true,
          computeClass,
          formalSpec,
          benchmarkTasks,
        });
        valid = res.valid;
        errors = res.errors;
        submission = res.submission;
        formalProofStatus = res.formalProofStatus;
        computedBenchmarkOutcome = res.computedBenchmarkOutcome;
        hypothesisVerdict = res.hypothesisVerdict;
        hypothesisForm = res.hypothesisForm;
        hypothesisClauseResults = res.hypothesisClauseResults;
        preregistered = res.ensemble?.preregistered;
        memberResults = res.memberResults;
        ensemble = res.ensemble;
        relaxationDiffusionAmplitudeChangesSign = res.relaxationDiffusionAmplitudeChangesSign;
        if (res.estimatedCellSteps !== undefined) estimatedCellSteps = res.estimatedCellSteps;
      }
    } catch (err) {
      errors = [`Submission JSON parse error: ${err instanceof Error ? err.message : String(err)}`];
    }
    // ADR-002 D4: the ensemble limit is re-set from the first run measured on a CI runner.
    elapsedMs = Date.now() - startedAt;
  }

  const reportFailure = (): number => {
    const failLines = [
      '### Verification Report: FAILED',
      '',
      'The submitted experiment failed automated verification against `src/core`:',
      '',
      ...errors.map((e, idx) => `${idx + 1}. ${sanitizeMarkdownInline(e)}`),
      '',
      'Generate a valid payload directly from the lab UI (**Snapshots -> Submit to Lab Database**) or via `NEON_AGENT.execute({ op: "buildSubmission" })`.',
      '',
    ];
    const report = failLines.join('\n');
    console.error(report);
    writeReport(args.reportFile, report);
    writeJsonFile(args.resultFile, {
      valid: false,
      errors,
      computeClass,
      ...(hypothesisForm ? { hypothesisForm } : {}),
      ...(estimatedCellSteps !== undefined ? { estimatedCellSteps } : {}),
      ...(elapsedMs !== undefined ? { elapsedMs } : {}),
    });
    return 1;
  };

  if (valid && submission) {
    const repro = submission.reproduction;
    const width = repro.mode === 'snapshot' ? repro.snapshot.width : repro.width;
    const height = repro.mode === 'snapshot' ? repro.snapshot.height : repro.height;
    const c = submission.claimed;
    const formalLabel =
      formalProofStatus === 'verified-against-spec'
        ? 'Formal Proof (verified against formal-spec.json)'
        : 'Formal Proof (unverified attestation)';
    const canonicalJson = `${JSON.stringify(submission, null, 2)}\n`;
    const published = describePublishedRecord(submission.id, canonicalJson);

    // ADR-001 D4: the publish path never rewrites a published record under its id.
    if (args.writeCommunity && published && !published.same) {
      errors = [
        `Nothing was written: a different record is already published under this id as \`${published.path}\`. ` +
          'A published record is not rewritten in place (ADR-001 D4): a correction is an entry in "corrections" a maintainer adds to it, a replacement is a new record that carries "obsoletes".',
      ];
      return reportFailure();
    }

    if (args.writeCommunity) {
      if (!fs.existsSync(COMMUNITY_DIR)) {
        fs.mkdirSync(COMMUNITY_DIR, { recursive: true });
      }
      // The same record again leaves the published file as it is.
      if (!published) {
        fs.writeFileSync(path.join(COMMUNITY_DIR, `${submission.id}.json`), canonicalJson, 'utf8');
      }
      const catalogRes = collectAndVerifyCommunityFiles(benchmarkTasks);
      if (!catalogRes.ok) {
        console.error('Catalog check failed after writing community submission:', catalogRes.errors);
        return 1;
      }
      const index = buildCanonicalIndex(catalogRes.entries);
      // An index that is already up to date stays as it is (compared by content, as `--check-index` does).
      const indexJson = `${JSON.stringify(index, null, 2)}\n`;
      if (!fs.existsSync(INDEX_PATH) || fs.readFileSync(INDEX_PATH, 'utf8').replace(/\r\n/g, '\n') !== indexJson) {
        fs.writeFileSync(INDEX_PATH, indexJson, 'utf8');
      }
    }

    const reportLines = [
      '### Verification Report: PASSED',
      '',
      'Replayed independently against `src/core` engine, observables, and reversibility self-test.',
      '',
      '| Field | Verified Value |',
      '| --- | --- |',
      `| Submission ID | \`${sanitizeCodeSpan(submission.id)}\` |`,
      ...(published
        ? [
            published.same
              ? `| Catalogue | already published as \`${published.path}\`: this record, unchanged |`
              : `| Catalogue | a different record is already published under this ID as \`${published.path}\`; it is not rewritten: publishing this record over it is refused (ADR-001 D4) |`,
          ]
        : []),
      `| Verification Tier | \`${classifySubmissionVerification(submission).verificationTier}\` (\`${classifySubmissionVerification(submission).verifiedLayers.join(', ')}\`) |`,
      formatHypothesisVerdictRow(hypothesisVerdict, hypothesisForm, ensemble, hypothesisClauseResults),
      `| Title | ${sanitizeMarkdownInline(submission.title)} |`,
      `| Submitted Author | \`${sanitizeCodeSpan(submission.author)}\` (${submission.authorType})${issueAuthor ? ` via @${sanitizeCodeSpan(issueAuthor)}` : ''} |`,
      `| Reproduction Mode | \`${repro.mode}\` |`,
      `| Lattice / Step | \`${width}x${height}\` @ step \`${c.stepCount}\` (phase \`${c.nextPhase}\`) |`,
      `| Live Cells | \`${c.liveCells}\` |`,
      `| State Hash | \`${c.stateHash}\` |`,
      `| Rule Order / Flags | order \`${c.ruleOrder ?? 'N/A'}\`, reversible=\`${c.isReversible}\`, conserving=\`${c.isParticleConserving}\` |`,
      `| Block Entropy H_2x2 | \`${c.blockEntropyBits.toFixed(6)} bits\` |`,
      `| Active Perimeter | \`${c.activePerimeterEdges}\` |`,
      ...(c.physics
        ? [
            `| Physics (S(k) / P / Clusters) | \`parsevalMeanS=${c.physics.parsevalMeanS.toFixed(6)}\`, \`p=(${c.physics.canonicalPx},${c.physics.canonicalPy})\`, \`components4=${c.physics.componentCount4}\` (max \`${c.physics.maxComponentSize4}\`)${c.physics.radialBins ? `, \`radialBins=${c.physics.radialBins.length}\`` : ''} |`,
            ...(c.physics.tracking
              ? [
                  `| Component Tracking (${c.physics.tracking.deltaSteps} steps) | matched=\`${c.physics.tracking.matchedCount}\`, \`p_tracked=(${c.physics.tracking.totalTrackedMomentum.px},${c.physics.tracking.totalTrackedMomentum.py})\` |`,
                ]
              : []),
            ...[c.physics.modeRelaxationDiffusion ?? c.physics.modeDiffusion]
              .filter((pd) => pd !== undefined)
              .map(
                (pd) =>
                  `| Mode Relaxation Diffusion (${pd!.scope}) | \`D=${pd!.diffusionCoefficientD.toFixed(6)}\`, \`R^2=${pd!.rSquared.toFixed(6)}\`${relaxationDiffusionAmplitudeChangesSign === true ? `. **${RELAXATION_DIFFUSION_SIGN_CHANGE_NOTE}**` : ''} |`,
              ),
            ...(c.physics.loschmidtEcho
              ? [
                  `| Loschmidt Echo (${c.physics.loschmidtEcho.steps} steps) | \`finalH=${c.physics.loschmidtEcho.finalHammingDistance}\`, \`maxH=${c.physics.loschmidtEcho.maxHammingDistance}\` |`,
                ]
              : []),
          ]
        : []),
      `| References | \`${submission.references?.length ?? 0}\` |`,
      ...(submission.runPassport
        ? [
            `| Run Passport (self-reported) | model=\`${sanitizeCodeSpan(submission.runPassport.model || 'N/A')}\`, rev=\`${sanitizeCodeSpan(submission.runPassport.modelRevision || 'N/A')}\`, quant=\`${sanitizeCodeSpan(submission.runPassport.quantFile || 'N/A')}\`, engine=\`${sanitizeCodeSpan(submission.runPassport.inferenceEngine || 'N/A')}\` (\`${sanitizeCodeSpan(submission.runPassport.inferenceEngineVersion || 'N/A')}\`), harness=\`${sanitizeCodeSpan(submission.runPassport.harness || 'N/A')}\`, temp=\`${submission.runPassport.temperature ?? 'N/A'}\`, maxTokens=\`${submission.runPassport.maxTokens ?? 'N/A'}\` |`,
          ]
        : []),
      ...(submission.benchmarkRun
        ? [
            (() => {
              const effectiveOutcome =
                computedBenchmarkOutcome ?? submission.benchmarkRun.outcome ?? 'fail';
              const outcomeSource =
                computedBenchmarkOutcome !== undefined
                  ? submission.benchmarkRun.outcome &&
                    submission.benchmarkRun.outcome !== computedBenchmarkOutcome
                    ? `verifier (submitted=${submission.benchmarkRun.outcome.toUpperCase()})`
                    : 'verifier'
                  : 'self-reported';
              return `| Benchmark Run | task=\`${sanitizeCodeSpan(submission.benchmarkRun.taskId)}\`, seed=\`${sanitizeCodeSpan(submission.benchmarkRun.seed)}\`, outcome=\`${effectiveOutcome.toUpperCase()}\` (${outcomeSource}), commands=\`${submission.benchmarkRun.commandLog.length}\`, replayVerified=\`${String(submission.benchmarkRun.replayVerified ?? true)}\` (submitter field; the evidence of replay is the verified layers above) |`;
            })(),
          ]
        : []),
      ...(submission.formalProof
        ? [
            `| ${formalLabel} | theorem=\`${sanitizeCodeSpan(submission.formalProof.theorem)}\`, lean=\`${sanitizeCodeSpan(submission.formalProof.leanVersion)}\`, axiomsVerified=\`${String(submission.formalProof.axiomsVerified)}\`, specHash=\`${sanitizeCodeSpan(submission.formalProof.specHash.slice(0, 16))}...\` |`,
          ]
        : []),
      `| Reversibility (${submission.reversibilityCheckSteps} steps) | \`${c.reversibilityPassed ? 'PASS' : 'FAIL'}\` |`,
      ...(c.sound
        ? [
            `| Sound | ${c.sound.notes.length} notes on the \`${c.sound.instrument}\`, excitation \`${c.sound.excitation}\`, seed \`${c.sound.seed}\`: pcmSha256 \`${c.sound.pcmSha256.slice(0, 16)}...\` rendered again in CI, equal (soundVersion \`${sanitizeCodeSpan(c.sound.soundVersion)}\`, ADR-005); the hash is certified, not the timbre |`,
          ]
        : []),
      '',
      ...(computeClass === 'sound'
        ? [
            // ADR-005 D4: MAX_SOUND_CELL_STEPS is re-set from these runner times.
            `**Sound compute:** class \`sound\`, ${String(estimatedCellSteps ?? 'unknown')} estimated cell-steps, ${formatSeconds(elapsedMs)} on this runner.`,
            '',
          ]
        : []),
      ...(hypothesisForm === 'ensemble'
        ? [
            `**Ensemble compute:** class \`${computeClass}\`, ${ensemble?.membersTotal ?? 0} members, ${String(estimatedCellSteps ?? 'unknown')} estimated cell-steps, ${formatSeconds(elapsedMs)} on this runner.`,
            '',
            'Per-member results, computed by the verifier (ADR-002 D6). The catalogue index entry carries all of them.',
            '',
            '| Member | Group | Values | Clauses hold |',
            '| --- | --- | --- | --- |',
            ...(memberResults ?? []).slice(0, MAX_REPORT_MEMBERS).map(formatMemberRow),
            ...((memberResults?.length ?? 0) > MAX_REPORT_MEMBERS
              ? [`| ${memberResults!.length - MAX_REPORT_MEMBERS} more rows | | | |`]
              : []),
            '',
          ]
        : []),
      ...(args.writeCommunity
        ? [
            published
              ? `Already in the community catalog at \`${published.path}\`; left unchanged.`
              : `Added to community catalog at \`public/experiments/community/${submission.id}.json\`.`,
          ]
        : ['Maintainers can add the `approved` label to automatically open a Pull Request adding this experiment to `public/experiments/community/`.']),
      '',
    ];
    const report = reportLines.join('\n');
    console.log(report);
    writeReport(args.reportFile, report);
    writeJsonFile(args.resultFile, {
      valid: true,
      errors: [],
      id: submission.id,
      title: sanitizeIssueTitle(submission.title),
      author: sanitizeCodeSpan(submission.author),
      stateHash: submission.claimed.stateHash,
      ...(formalProofStatus ? { formalProofStatus } : {}),
      ...(computedBenchmarkOutcome ? { computedBenchmarkOutcome } : {}),
      ...(hypothesisVerdict ? { hypothesisVerdict } : {}),
      ...(hypothesisForm ? { hypothesisForm } : {}),
      ...(hypothesisClauseResults ? { hypothesisClauseResults } : {}),
      ...(preregistered !== undefined ? { preregistered } : {}),
      ...(memberResults ? { memberResults } : {}),
      ...(ensemble ? { ensemble } : {}),
      computeClass,
      ...(estimatedCellSteps !== undefined ? { estimatedCellSteps } : {}),
      ...(elapsedMs !== undefined ? { elapsedMs } : {}),
    });
    return 0;
  }

  return reportFailure();
}

function main(): number {
  const args = parseArgs(process.argv.slice(2));

  if (args.detectForm) {
    return runDetectForm();
  }
  if (args.verifyIssue) {
    return runVerifyIssue(args);
  }

  let benchmarkTasks = loadBenchmarkTasks();
  if (args.benchmarkTasksFile !== null) {
    // Refused rather than skipped: falling back to the checkout's tasks is what the flag exists to prevent.
    const given = readBenchmarkTasksFile(args.benchmarkTasksFile);
    if (given === null) {
      console.error(`FAIL: --benchmark-tasks must name a readable file with a "tasks" array (got "${args.benchmarkTasksFile}").`);
      return 2;
    }
    benchmarkTasks = given;
  }

  const check = collectAndVerifyCommunityFiles(benchmarkTasks);
  if (!check.ok) {
    for (const err of check.errors) {
      console.error(`FAIL: ${err}`);
    }
    return 1;
  }
  const canonical = buildCanonicalIndex(check.entries);
  console.log(
    `Verified ${check.entries.length} community submission(s) successfully (benchmark-replayed: ${canonical.tierCounts['benchmark-replayed']}, physics-dynamical: ${canonical.tierCounts['physics-dynamical']}, physics-snapshot: ${canonical.tierCounts['physics-snapshot']}, legacy-1.5: ${canonical.tierCounts['legacy-1.5']}).`,
  );
  const canonicalJson = `${JSON.stringify(canonical, null, 2)}\n`;

  if (args.buildIndex) {
    fs.writeFileSync(INDEX_PATH, canonicalJson, 'utf8');
    console.log(`Wrote ${INDEX_PATH} (${canonical.count} entries).`);
  }

  if (args.checkIndex) {
    if (!fs.existsSync(INDEX_PATH)) {
      console.error(`FAIL: Missing index file at ${INDEX_PATH}. Run verify:submissions:build.`);
      return 1;
    }
    // Compared by content: a checkout with CRLF line endings carries the same index.
    const diskJson = fs.readFileSync(INDEX_PATH, 'utf8').replace(/\r\n/g, '\n');
    if (diskJson !== canonicalJson) {
      console.error(`FAIL: ${INDEX_PATH} is out of date. Run npm run verify:submissions:build.`);
      return 1;
    }
    console.log(`Index file ${INDEX_PATH} is up to date.`);
  }

  return 0;
}

process.exitCode = main();
