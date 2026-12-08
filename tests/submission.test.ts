import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MargolusEngine } from '../src/core/engine.ts';
import { applyPreset } from '../src/core/presets.ts';
import { BASE_RULE, ROTATION_CW_RULE } from '../src/core/rules.ts';
import { ImportValidationError, parseAndValidateImport } from '../src/core/serialization.ts';
import {
  type CommunityCatalogIndex,
  buildSubmissionFromEngine,
  computeStateHash,
  extractSubmissionJsonFromMarkdown,
  verifySubmission,
} from '../src/core/submission.ts';
import type { SnapshotParams } from '../src/core/types.ts';

describe('Community submission builder, verifier, and catalog integrity', () => {
  it('computeStateHash is deterministic and sensitive to cell, phase, and rule edits', () => {
    const e1 = new MargolusEngine({ width: 16, height: 16, rule: BASE_RULE });
    e1.setCell(4, 4, 1);
    const h0 = computeStateHash(e1.width, e1.height, e1.nextPhase, e1.rule, e1.cells);
    expect(h0).toMatch(/^fnv1a64:[0-9a-f]{16}$/);
    expect(computeStateHash(e1.width, e1.height, e1.nextPhase, e1.rule, e1.cells)).toBe(h0);

    // Flip cell
    e1.setCell(5, 4, 1);
    const hCell = computeStateHash(e1.width, e1.height, e1.nextPhase, e1.rule, e1.cells);
    expect(hCell).not.toBe(h0);
    e1.setCell(5, 4, 0);

    // Flip phase
    e1.nextPhase = 1;
    const hPhase = computeStateHash(e1.width, e1.height, e1.nextPhase, e1.rule, e1.cells);
    expect(hPhase).not.toBe(h0);
    e1.nextPhase = 0;

    // Change rule
    e1.setRule([...ROTATION_CW_RULE]);
    const hRule = computeStateHash(e1.width, e1.height, e1.nextPhase, e1.rule, e1.cells);
    expect(hRule).not.toBe(h0);
  });

  it('auto-selects preset, sparse, and snapshot reproduction modes accurately', () => {
    // 1. Clean preset run -> preset mode + live reproductionUrl
    const pEngine = new MargolusEngine({ width: 64, height: 64, rule: [...ROTATION_CW_RULE] });
    const pParams: SnapshotParams = {
      seed: 'rot-preset',
      density: 0.2,
      preset: 'colliding',
      edited: false,
    };
    applyPreset(pEngine, pParams.preset, pParams.seed, pParams.density);
    for (let i = 0; i < 8; i += 1) pEngine.stepForward();

    const presetBundle = buildSubmissionFromEngine(pEngine, pParams, {
      title: 'Clean Preset Rotation',
      author: 'researcher',
      authorType: 'human',
      hypothesis: 'Deterministic preset replay matches exact hash.',
      labVersion: '1.5.0',
      submittedAt: '2026-12-06T10:00:00.000Z',
    });
    expect(presetBundle.submission.reproduction.mode).toBe('preset');
    expect(presetBundle.reproductionUrl).toContain('preset=colliding');
    expect(presetBundle.reproductionUrl).toContain('steps=8');
    expect(presetBundle.issueUrlTruncated).toBe(false);
    expect(verifySubmission(presetBundle.submission).valid).toBe(true);

    // 2. Edited sparse field -> sparse mode
    const sEngine = new MargolusEngine({ width: 64, height: 64, rule: [...BASE_RULE] });
    sEngine.setCell(10, 10, 1);
    sEngine.setCell(11, 11, 1);
    sEngine.stepForward();
    const sParams: SnapshotParams = {
      seed: 'manual',
      density: 0,
      preset: 'empty',
      edited: true,
    };
    const sparseBundle = buildSubmissionFromEngine(sEngine, sParams, {
      title: 'Manual Sparse Glider Pair',
      author: 'bot-1',
      authorType: 'agent',
      hypothesis: 'Sparse coordinates reproduce step=1 phase=1 bit-for-bit.',
      labVersion: '1.5.0',
      submittedAt: '2026-12-06T10:05:00.000Z',
    });
    expect(sparseBundle.submission.reproduction.mode).toBe('sparse');
    expect(sparseBundle.reproductionUrl).toBeNull();
    expect(verifySubmission(sparseBundle.submission).valid).toBe(true);

    // 3. Dense edited field (> 2048 live cells) -> snapshot mode + truncated URL guard
    const dEngine = new MargolusEngine({ width: 64, height: 64, rule: [...BASE_RULE] });
    const dParams: SnapshotParams = {
      seed: 'dense-1',
      density: 0.75,
      preset: 'random',
      edited: true,
    };
    applyPreset(dEngine, 'random', dParams.seed, dParams.density);
    expect(dEngine.getLiveCount()).toBeGreaterThan(2048);

    const snapBundle = buildSubmissionFromEngine(dEngine, dParams, {
      title: 'Dense Edited Field',
      author: 'researcher',
      hypothesis: 'Fallback to full snapshot when liveCoords exceeds 2048.',
      labVersion: '1.5.0',
      submittedAt: '2026-12-06T10:10:00.000Z',
    });
    expect(snapBundle.submission.reproduction.mode).toBe('snapshot');
    expect(snapBundle.issueUrlTruncated).toBe(true);
    expect(snapBundle.prUrlTruncated).toBe(true);
    expect(verifySubmission(snapBundle.submission).valid).toBe(true);
  });

  it('rejects tampered metrics, disallowed non-reversible rules, invalid slugs, and bad sparse coords', () => {
    const engine = new MargolusEngine({ width: 64, height: 64, rule: [...BASE_RULE] });
    const params: SnapshotParams = {
      seed: 'tamper-seed',
      density: 0.25,
      preset: 'cluster',
      edited: false,
    };
    applyPreset(engine, params.preset, params.seed, params.density);
    engine.stepForward();

    const base = buildSubmissionFromEngine(engine, params, {
      title: 'Integrity Baseline',
      author: 'tester',
      hypothesis: 'Tampering any claimed metric must fail verification.',
      labVersion: '1.5.0',
      submittedAt: '2026-12-06T11:00:00.000Z',
    }).submission;

    const clone = () => JSON.parse(JSON.stringify(base)) as typeof base;

    const badHash = clone();
    badHash.claimed.stateHash = 'fnv1a64:0000000000000000';
    expect(verifySubmission(badHash).valid).toBe(false);

    const badEntropy = clone();
    badEntropy.claimed.blockEntropyBits = badEntropy.claimed.blockEntropyBits + 0.05;
    expect(verifySubmission(badEntropy).valid).toBe(false);

    const badLive = clone();
    badLive.claimed.liveCells = badLive.claimed.liveCells + 1;
    expect(verifySubmission(badLive).valid).toBe(false);

    const badRev = clone();
    badRev.claimed.reversibilityPassed = false;
    expect(verifySubmission(badRev).valid).toBe(false);

    const badId = clone();
    badId.id = 'INVALID SLUG!';
    expect(verifySubmission(badId).valid).toBe(false);

    // Non-reversible rule without allowNonReversible fails
    const nonRevEngine = new MargolusEngine({
      width: 64,
      height: 64,
      rule: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 14],
    });
    const nonRevSub = buildSubmissionFromEngine(
      nonRevEngine,
      { seed: 'nr', density: 0, preset: 'empty', edited: false },
      {
        title: 'Non-Rev Test',
        author: 'tester',
        hypothesis: 'Non-reversible table is rejected unless allowNonReversible=true.',
        labVersion: '1.5.0',
      },
    ).submission;
    expect(verifySubmission(nonRevSub).valid).toBe(true);
    const disallowedNonRev = JSON.parse(JSON.stringify(nonRevSub)) as typeof nonRevSub;
    if (disallowedNonRev.reproduction.mode === 'preset') {
      disallowedNonRev.reproduction.allowNonReversible = false;
    }
    expect(verifySubmission(disallowedNonRev).valid).toBe(false);

    // Duplicate & out-of-bounds coords in sparse mode
    const sEngine = new MargolusEngine({ width: 64, height: 64 });
    sEngine.setCell(2, 2, 1);
    const sparse = buildSubmissionFromEngine(
      sEngine,
      { seed: 'sp', density: 0, preset: 'empty', edited: true },
      {
        title: 'Sparse Bounds',
        author: 'tester',
        hypothesis: 'Sparse coordinates are validated for duplicates and torus bounds.',
        labVersion: '1.5.0',
      },
    ).submission;

    const dupCoord = JSON.parse(JSON.stringify(sparse)) as typeof sparse;
    if (dupCoord.reproduction.mode === 'sparse') {
      dupCoord.reproduction.liveCoords.push([2, 2]);
    }
    expect(verifySubmission(dupCoord).valid).toBe(false);

    const oobCoord = JSON.parse(JSON.stringify(sparse)) as typeof sparse;
    if (oobCoord.reproduction.mode === 'sparse') {
      oobCoord.reproduction.liveCoords[0] = [999, 2];
    }
    expect(verifySubmission(oobCoord).valid).toBe(false);
  });

  it('extracts submission JSON from Issue Markdown formats', () => {
    const engine = new MargolusEngine({ width: 64, height: 64 });
    applyPreset(engine, 'colliding', 'md-1', 0.2);
    const bundle = buildSubmissionFromEngine(
      engine,
      { seed: 'md-1', density: 0.2, preset: 'colliding', edited: false },
      {
        title: 'Markdown Extract Test',
        author: 'agent-x',
        authorType: 'agent',
        hypothesis: 'Markdown Issue extractor recovers submission JSON deterministically.',
        labVersion: '1.5.0',
      },
    );

    const extractedTagged = extractSubmissionJsonFromMarkdown(bundle.issueMarkdown);
    expect(extractedTagged).not.toBeNull();
    expect(verifySubmission(JSON.parse(extractedTagged!)).valid).toBe(true);

    const genericFence = `### Submission JSON\n\n\`\`\`json\n${bundle.json}\n\`\`\``;
    expect(verifySubmission(JSON.parse(extractSubmissionJsonFromMarkdown(genericFence)!)).valid).toBe(
      true,
    );

    const rawRegion = `### Submission JSON\n\n${bundle.json}\n`;
    expect(verifySubmission(JSON.parse(extractSubmissionJsonFromMarkdown(rawRegion)!)).valid).toBe(
      true,
    );

    expect(extractSubmissionJsonFromMarkdown('No payload here')).toBeNull();
  });

  it('parseAndValidateImport accepts valid submissions and enforces allowNonReversible', () => {
    const engine = new MargolusEngine({ width: 64, height: 64, rule: [...ROTATION_CW_RULE] });
    const params: SnapshotParams = {
      seed: 'imp-1',
      density: 0.2,
      preset: 'colliding',
      edited: false,
    };
    applyPreset(engine, params.preset, params.seed, params.density);
    engine.stepForward();

    const sub = buildSubmissionFromEngine(engine, params, {
      title: 'Importable Submission',
      author: 'mikhashev',
      hypothesis: 'Valid submission JSON imports cleanly into formatVersion=1 snapshot.',
      labVersion: '1.5.0',
    }).submission;

    const imported = parseAndValidateImport(JSON.stringify(sub), 'en');
    expect(imported.kind).toBe('snapshot');
    expect(imported.snapshot?.stepCount).toBe(1);

    const tampered = JSON.parse(JSON.stringify(sub)) as typeof sub;
    tampered.claimed.liveCells = 999;
    expect(() => parseAndValidateImport(JSON.stringify(tampered), 'en')).toThrow(
      ImportValidationError,
    );

    // Non-reversible submission requires allowNonReversible: true
    const nrEngine = new MargolusEngine({
      width: 64,
      height: 64,
      rule: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 14],
    });
    const nrSub = buildSubmissionFromEngine(
      nrEngine,
      { seed: 'nr-imp', density: 0, preset: 'empty', edited: false },
      {
        title: 'Non-Rev Import Check',
        author: 'tester',
        hypothesis: 'Non-reversible submission import requires explicit opt-in flag.',
        labVersion: '1.5.0',
      },
    ).submission;

    try {
      parseAndValidateImport(JSON.stringify(nrSub), 'en', { allowNonReversible: false });
      expect.unreachable('Expected E_RULE_NOT_REVERSIBLE');
    } catch (err) {
      expect(err).toBeInstanceOf(ImportValidationError);
      expect((err as ImportValidationError).code).toBe('E_RULE_NOT_REVERSIBLE');
    }

    const okNonRev = parseAndValidateImport(JSON.stringify(nrSub), 'en', {
      allowNonReversible: true,
    });
    expect(okNonRev.ruleValidation.isReversible).toBe(false);
  });

  it('all committed files in public/experiments/community/ and index.json pass verification', () => {
    const commDir = path.resolve(process.cwd(), 'public/experiments/community');
    const indexPath = path.join(commDir, 'index.json');
    expect(fs.existsSync(indexPath)).toBe(true);

    const catalog = JSON.parse(fs.readFileSync(indexPath, 'utf-8')) as CommunityCatalogIndex;
    expect(catalog.schemaVersion).toBe(1);
    expect(catalog.count).toBe(catalog.entries.length);
    // Every record file is in the index, and the counts are tallies of the entries. No fixed
    // number: a hardcoded count failed the bot PR that added the tenth record (run 47954580786).
    const recordFiles = fs
      .readdirSync(commDir)
      .filter((name) => name.endsWith('.json') && name !== 'index.json');
    expect(catalog.entries.map((entry) => entry.path.split('/').pop()).sort()).toEqual(recordFiles.sort());
    const tierTally: Record<string, number> = {
      'legacy-1.5': 0,
      'physics-snapshot': 0,
      'physics-dynamical': 0,
      'benchmark-replayed': 0,
    };
    const outcomeTally: Record<string, number> = { pass: 0, fail: 0, error: 0, timeout: 0 };
    for (const entry of catalog.entries) {
      tierTally[entry.verificationTier] += 1;
      if (entry.benchmarkSummary) outcomeTally[entry.benchmarkSummary.outcome] += 1;
    }
    expect(catalog.tierCounts).toEqual(tierTally);
    expect(catalog.outcomeCounts).toEqual(outcomeTally);

    for (const entry of catalog.entries) {
      const fullPath = path.resolve(process.cwd(), 'public', entry.path);
      expect(fs.existsSync(fullPath)).toBe(true);
      const raw = JSON.parse(fs.readFileSync(fullPath, 'utf-8'));
      // Published records may carry maintainers' corrections (ADR-001 D4).
      const res = verifySubmission(raw, { allowCorrections: true });
      expect(res.valid, `${entry.path}: ${res.errors.join('; ')}`).toBe(true);
      expect(res.submission?.id).toBe(entry.id);
      expect(res.submission?.claimed.stateHash).toBe(entry.stateHash);
      if (entry.verificationTier === 'physics-dynamical') {
        // No rule asks a dynamical record for two references (the tenth record has one);
        // the index only has to count what the record carries.
        expect(entry.referencesCount).toBe(entry.references?.length ?? 0);
        expect(entry.verifiedLayers).toContain('structure-factor-bins');
      } else if (entry.verificationTier === 'physics-snapshot') {
        expect(entry.verifiedLayers).toContain('physics-snapshot');
        expect(entry.verifiedLayers).toContain('structure-factor-bins');
      } else if (entry.verificationTier === 'benchmark-replayed') {
        expect(entry.verifiedLayers).toContain('command-replay');
        expect(entry.benchmarkSummary?.replayVerified).toBe(true);
        // A run passport is optional; when present, it is the submitter's word.
        if (entry.runPassport) expect(entry.runPassport.provenance).toBe('self-reported');
      } else {
        expect(entry.verificationTier).toBe('legacy-1.5');
      }
    }
  });

  it('embeds verified claimed.physics (radialBins + tracking/modeRelaxationDiffusion/loschmidtEcho), references, and enforces unified hypothesis gate', () => {
    const engine = new MargolusEngine({ width: 64, height: 64, rule: [...BASE_RULE] });
    applyPreset(engine, 'random', 'phys-sub-seed', 0.25);

    // Unified gate: buildSubmissionFromEngine throws on missing or placeholder hypothesis
    expect(() =>
      buildSubmissionFromEngine(
        engine,
        { seed: 'phys-sub-seed', density: 0.25, preset: 'random', edited: false },
        { title: 'Missing Hyp', author: 'phys-tester', hypothesis: 'too short', labVersion: '2.1.0' },
      ),
    ).toThrow(/hypothesis/i);

    const bundle = buildSubmissionFromEngine(
      engine,
      { seed: 'phys-sub-seed', density: 0.25, preset: 'random', edited: false },
      {
        title: 'Verified Dynamical Physics Claim',
        author: 'phys-tester',
        authorType: 'agent',
        hypothesis: 'Random 25% BBM state obeys Parseval S(k)=1-rho, diffusion caging, and reversible Loschmidt echo.',
        labVersion: '2.1.0',
        physicsOptions: {
          radialBins: 6,
          modeRelaxationDiffusion: {
            baseDensity: 0.25,
            modeIndex: 2,
            steps: 24,
            sampleEvery: 2,
            trials: 2,
            seed: 'dyn-diff',
          },
          loschmidtEcho: { steps: 12, x: 16, y: 16 },
        },
        references: [
          {
            title: 'Physics-like models of computation',
            authors: 'Norman Margolus',
            year: 1984,
            doi: '10.1016/0167-2789(84)90252-5',
            openAlexId: 'W2016397907',
          },
        ],
      },
    );
    expect(bundle.submission.claimed.physics?.radialBinCount).toBe(6);
    expect(bundle.submission.claimed.physics?.radialBins?.length).toBe(6);
    expect(bundle.submission.claimed.physics?.modeRelaxationDiffusion?.scope).toBe('rule-ensemble-probe');
    expect(bundle.submission.claimed.physics?.modeRelaxationDiffusion?.usesCurrentField).toBe(false);
    expect(bundle.submission.claimed.physics?.modeDiffusion).toBeUndefined();
    expect(bundle.submission.claimed.physics?.loschmidtEcho?.steps).toBe(12);
    expect(bundle.submission.references?.length).toBe(1);
    expect(
      verifySubmission(bundle.submission, { requirePhysics: true }).valid,
    ).toBe(true);

    // Standalone tracking verification
    const pEngine = new MargolusEngine({ width: 64, height: 64, rule: [...BASE_RULE] });
    pEngine.setCell(4, 4, 1);
    const trackBundle = buildSubmissionFromEngine(
      pEngine,
      { seed: 'trk', density: 0, preset: 'empty', edited: true },
      {
        title: 'Single BBM Tracking Check',
        author: 'phys-tester',
        hypothesis: 'Single BBM particle yields unit diagonal velocity and momentum p=(1,1).',
        labVersion: '2.1.0',
        physicsOptions: { tracking: { deltaSteps: 6, connectivity: 4 } },
      },
    );
    expect(verifySubmission(trackBundle.submission).valid).toBe(true);
    const badTrack = JSON.parse(trackBundle.json) as typeof trackBundle.submission;
    badTrack.claimed.physics!.tracking!.totalTrackedMomentum.px = -99;
    expect(verifySubmission(badTrack).errors.some((e) => e.includes('totalTrackedMomentum.px'))).toBe(true);

    const badBins = JSON.parse(bundle.json) as typeof bundle.submission;
    badBins.claimed.physics!.radialBins![0].meanS = 999;
    expect(verifySubmission(badBins).errors.some((e) => e.includes('radialBins[0].meanS'))).toBe(true);

    const badDiff = JSON.parse(bundle.json) as typeof bundle.submission;
    badDiff.claimed.physics!.modeRelaxationDiffusion!.diffusionCoefficientD = 99;
    expect(verifySubmission(badDiff).errors.some((e) => e.includes('modeRelaxationDiffusion.diffusionCoefficientD'))).toBe(true);

    // Option A (Mike #290): a record published under the former name "modeDiffusion" still
    // verifies, and is checked as strictly; a record may not carry both names
    const legacy = JSON.parse(bundle.json) as typeof bundle.submission;
    legacy.claimed.physics!.modeDiffusion = legacy.claimed.physics!.modeRelaxationDiffusion;
    delete legacy.claimed.physics!.modeRelaxationDiffusion;
    expect(verifySubmission(legacy, { requirePhysics: true }).errors).toEqual([]);
    const legacyBad = structuredClone(legacy);
    legacyBad.claimed.physics!.modeDiffusion!.diffusionCoefficientD = 99;
    expect(verifySubmission(legacyBad).errors.some((e) => e.includes('physics.modeDiffusion.diffusionCoefficientD'))).toBe(true);
    const both = JSON.parse(bundle.json) as typeof bundle.submission;
    both.claimed.physics!.modeDiffusion = both.claimed.physics!.modeRelaxationDiffusion;
    expect(verifySubmission(both).errors.join(' ')).toContain('carries both "modeRelaxationDiffusion"');

    const badEcho = JSON.parse(bundle.json) as typeof bundle.submission;
    badEcho.claimed.physics!.loschmidtEcho!.finalHammingDistance = 0;
    expect(verifySubmission(badEcho).errors.some((e) => e.includes('loschmidtEcho.finalHammingDistance'))).toBe(true);

    const badRef = JSON.parse(bundle.json) as typeof bundle.submission;
    badRef.references![0].doi = 'not-a-doi';
    expect(verifySubmission(badRef).errors.some((e) => e.includes('references[0].doi'))).toBe(true);

    const badParseval = JSON.parse(bundle.json) as typeof bundle.submission;
    badParseval.claimed.physics!.parsevalMeanS = 0.1234;
    expect(verifySubmission(badParseval).errors.some((e) => e.includes('physics.parsevalMeanS'))).toBe(true);

    // Unified verifySubmission default: rejects placeholder hypothesis even without passing options
    const defaultHyp = JSON.parse(bundle.json) as typeof bundle.submission;
    defaultHyp.hypothesis = 'Reproducible 64x64 Margolus trajectory observation at step 0.';
    const strictCheck = verifySubmission(defaultHyp);
    expect(strictCheck.valid).toBe(false);
    expect(strictCheck.errors.some((e) => e.includes('hypothesis'))).toBe(true);
    expect(verifySubmission(defaultHyp, { requireHypothesis: false }).valid).toBe(true);
  });
});
