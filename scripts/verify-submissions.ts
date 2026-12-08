import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import {
  MAX_CI_CELL_STEPS,
  SUBMISSION_SCHEMA_VERSION,
  type BenchmarkOutcome,
  type BenchmarkTaskConditionSpec,
  type CommunityCatalogIndex,
  type CommunityIndexEntry,
  type ExperimentSubmissionV1,
  type FormalProofVerificationStatus,
  type FormalSpecReference,
  type SubmissionVerificationTier,
  checkObsoletionPairs,
  classifySubmissionVerification,
  estimateSubmissionCellSteps,
  extractSubmissionJsonFromMarkdown,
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

function loadBenchmarkTasks(): BenchmarkTaskConditionSpec[] {
  if (!fs.existsSync(BENCHMARK_TASKS_PATH)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(BENCHMARK_TASKS_PATH, 'utf8')) as {
      tasks?: unknown;
    };
    return Array.isArray(parsed.tasks) ? (parsed.tasks as BenchmarkTaskConditionSpec[]) : [];
  } catch {
    return [];
  }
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
  reportFile: string | null;
  resultFile: string | null;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = {
    checkAll: false,
    buildIndex: false,
    checkIndex: false,
    verifyIssue: false,
    writeCommunity: false,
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
    else if (token === '--report-file') {
      args.reportFile = argv[i + 1] ?? null;
      i += 1;
    } else if (token === '--result-file') {
      args.resultFile = argv[i + 1] ?? null;
      i += 1;
    }
  }

  if (!args.checkAll && !args.buildIndex && !args.checkIndex && !args.verifyIssue) {
    args.checkAll = true;
  }
  return args;
}

function collectAndVerifyCommunityFiles(): {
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
  const benchmarkTasks = loadBenchmarkTasks();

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
      maxCellSteps: MAX_CI_CELL_STEPS,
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

function writeJsonFile(filePath: string | null, payload: unknown): void {
  if (!filePath) return;
  fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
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

  if (!rawJson) {
    errors = [
      'Could not find a `neon-margolus-submission` JSON payload in the issue body.',
    ];
  } else {
    try {
      const parsed: unknown = JSON.parse(rawJson);
      const estimatedWork = estimateSubmissionCellSteps(parsed);
      if (estimatedWork !== null && estimatedWork > MAX_CI_CELL_STEPS) {
        errors = [
          `Estimated CI verification work (${estimatedWork} cell-steps) exceeds compute budget (${MAX_CI_CELL_STEPS} cell-steps).`,
        ];
      } else {
        const res = verifySubmission(parsed, {
          requireHypothesis: true,
          maxCellSteps: MAX_CI_CELL_STEPS,
          formalSpec,
          benchmarkTasks,
        });
        valid = res.valid;
        errors = res.errors;
        submission = res.submission;
        formalProofStatus = res.formalProofStatus;
        computedBenchmarkOutcome = res.computedBenchmarkOutcome;
        hypothesisVerdict = res.hypothesisVerdict;
      }
    } catch (err) {
      errors = [`Submission JSON parse error: ${err instanceof Error ? err.message : String(err)}`];
    }
  }

  if (valid && submission) {
    const repro = submission.reproduction;
    const width = repro.mode === 'snapshot' ? repro.snapshot.width : repro.width;
    const height = repro.mode === 'snapshot' ? repro.snapshot.height : repro.height;
    const c = submission.claimed;
    const formalLabel =
      formalProofStatus === 'verified-against-spec'
        ? 'Formal Proof (verified against formal-spec.json)'
        : 'Formal Proof (unverified attestation)';

    if (args.writeCommunity) {
      if (!fs.existsSync(COMMUNITY_DIR)) {
        fs.mkdirSync(COMMUNITY_DIR, { recursive: true });
      }
      const targetFile = path.join(COMMUNITY_DIR, `${submission.id}.json`);
      fs.writeFileSync(targetFile, `${JSON.stringify(submission, null, 2)}\n`, 'utf8');
      const catalogRes = collectAndVerifyCommunityFiles();
      if (!catalogRes.ok) {
        console.error('Catalog check failed after writing community submission:', catalogRes.errors);
        return 1;
      }
      const index = buildCanonicalIndex(catalogRes.entries);
      fs.writeFileSync(INDEX_PATH, `${JSON.stringify(index, null, 2)}\n`, 'utf8');
    }

    const reportLines = [
      '### Verification Report: PASSED',
      '',
      'Replayed independently against `src/core` engine, observables, and reversibility self-test.',
      '',
      '| Field | Verified Value |',
      '| --- | --- |',
      `| Submission ID | \`${sanitizeCodeSpan(submission.id)}\` |`,
      `| Verification Tier | \`${classifySubmissionVerification(submission).verificationTier}\` (\`${classifySubmissionVerification(submission).verifiedLayers.join(', ')}\`) |`,
      hypothesisVerdict === 'holds' || hypothesisVerdict === 'fails'
        ? `| Hypothesis Verdict | \`${hypothesisVerdict}\` (evaluated from \`checkableHypothesis\` replay clauses) |`
        : '| Hypothesis | not assessed: the numbers reproduce; whether the hypothesis holds is not checked (ADR-001) |',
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
            ...(c.physics.modeDiffusion
              ? [
                  `| Mode Diffusion (${c.physics.modeDiffusion.scope}) | \`D=${c.physics.modeDiffusion.diffusionCoefficientD.toFixed(6)}\`, \`R^2=${c.physics.modeDiffusion.rSquared.toFixed(6)}\` |`,
                ]
              : []),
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
      '',
      ...(args.writeCommunity
        ? [`Added to community catalog at \`public/experiments/community/${submission.id}.json\`.`]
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
    });
    return 0;
  }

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
  });
  return 1;
}

function main(): number {
  const args = parseArgs(process.argv.slice(2));

  if (args.verifyIssue) {
    return runVerifyIssue(args);
  }

  const check = collectAndVerifyCommunityFiles();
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
    const diskJson = fs.readFileSync(INDEX_PATH, 'utf8');
    if (diskJson !== canonicalJson) {
      console.error(`FAIL: ${INDEX_PATH} is out of date. Run npm run verify:submissions:build.`);
      return 1;
    }
    console.log(`Index file ${INDEX_PATH} is up to date.`);
  }

  return 0;
}

process.exitCode = main();
