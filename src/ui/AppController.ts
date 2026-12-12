import {
  AGENT_PROTOCOL_ID,
  AGENT_PROTOCOL_VERSION,
  AgentBridge,
  AgentProtocolError,
  type AgentLabHost,
  type AgentStateSnapshot,
  normalizeRelayUrl,
  parseUrlBootstrapConfig,
} from '../agent/AgentProtocol.ts';
import { SimulationLoop, type LoopMetrics } from '../app/SimulationLoop.ts';
import { MargolusEngine } from '../core/engine.ts';
import {
  analyzeRule,
  measureFieldObservables,
} from '../core/observables.ts';
import { applyPreset } from '../core/presets.ts';
import {
  BASE_RULE,
  CRITTERS_RULE,
  HPP_GAS_RULE,
  ROTATION_CW_RULE,
  SINGLE_ROTATION_RULE,
  generateArbitraryPermutationRule,
  generateConservativeRule,
  validateRule,
} from '../core/rules.ts';
import { exportConfig, exportSnapshot, parseAndValidateImport } from '../core/serialization.ts';
import {
  type BuildSubmissionInput,
  buildSubmissionFromEngine,
  type SubmissionClaimedSound,
  type BuiltSubmissionBundle,
  type CommunityCatalogIndex,
  type CommunityIndexEntry,
  isPlaceholderHypothesis,
} from '../core/submission.ts';
import type {
  BlockInspection,
  FieldSize,
  Locale,
  PresetId,
  ReversibilityTestResult,
  SnapshotParams,
} from '../core/types.ts';
import { i18n, resolveInitialLocale } from '../i18n/i18n.ts';
import type { TranslationKey } from '../i18n/translations.ts';
import { SceneController } from '../render/SceneController.ts';
import { NoLatticeView, type CameraMode, type LatticeView } from '../render/LatticeView.ts';
import { BlockInspectorView } from './BlockInspectorView.ts';
import { RuleEditorView, type RuleEditorMode } from './RuleEditorView.ts';
import { SimWorkerClient } from '../workers/SimWorkerClient.ts';
import { RATE as SOUND_RATE } from '../core/sound/excitation.ts';
import type { SoundNote } from '../core/sound/clavichord.ts';
import { parseMidi } from '../core/sound/midi.ts';
import { CLAIMED_SOUND_LIMITS, MAX_RENDER_NOTES, MAX_RENDER_SECS, checkRenderInput } from '../core/sound/render.ts';
import { ExcitationGas } from './excitationGas.ts';
import { pcmToWav } from './pcmWav.ts';
import { listeningVolume, pcmRmsDb } from './soundLevel.ts';
import { drawSoundPicture, soundPicture, type SoundPicture } from './soundPicture.ts';

/** Notes typed by hand on the Sound tab, played in turn; a MIDI file may carry up to MAX_RENDER_NOTES. */
const MAX_TYPED_NOTES = 8;
/** A MIDI file larger than this is refused before it is read (Anti, team chat 149 of 2026-12-11). */
const MAX_MIDI_FILE_BYTES = 1_000_000;

type PointerTool = 'inspect' | 'draw' | 'erase';

/** Members of an ensemble listed in the tooltip of its verdict badge (ADR-002 D6). */
const VERDICT_MEMBER_LINES = 12;

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`UI element #${id} not found.`);
  }
  return el as T;
}

/**
 * The ADR-002 D6 line of a record: the form of its checkable hypothesis and the judge's verdict,
 * with every member of an ensemble in the tooltip. `null` when the hypothesis is free text only.
 */
export function formatHypothesisVerdictLine(
  entry: Pick<
    CommunityIndexEntry,
    'hypothesisVerdict' | 'hypothesisForm' | 'ensemble' | 'preregistered' | 'memberResults'
  >,
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string,
): { text: string; title: string } | null {
  const verdict =
    entry.hypothesisVerdict === 'holds' || entry.hypothesisVerdict === 'fails'
      ? entry.hypothesisVerdict
      : null;
  if (!verdict) return null;
  const verdictText = t(verdict === 'holds' ? 'snap.verdictHolds' : 'snap.verdictFails');
  // The share is published only where a member clause judges the members (ADR-002 D1)
  const share =
    entry.ensemble && entry.ensemble.membersHold !== undefined
      ? t('snap.hypothesisEnsembleCount', {
          hold: entry.ensemble.membersHold,
          total: entry.ensemble.membersTotal,
        })
      : '';
  const text =
    entry.hypothesisForm === 'ensemble'
      ? t('snap.hypothesisEnsemble', { verdict: verdictText }) +
        share +
        (entry.preregistered ? t('snap.hypothesisPreregistered') : '')
      : t('snap.hypothesisReplay', { verdict: verdictText });
  const memberLines = (entry.memberResults ?? []).slice(0, VERDICT_MEMBER_LINES).map((member) =>
    [
      member.memberId,
      ...Object.entries(member.values).map(([key, value]) => `${key}=${String(value)}`),
      // A member no clause of which judges carries no verdict
      ...(member.holds === undefined
        ? []
        : [t(member.holds ? 'snap.verdictHolds' : 'snap.verdictFails')]),
    ].join(' · '),
  );
  const unlisted = (entry.memberResults?.length ?? 0) - memberLines.length;
  const title = [
    t('snap.hypothesisVerdictTitle'),
    ...(memberLines.length > 0 ? [t('snap.hypothesisMembersTitle', { members: memberLines.join('\n') })] : []),
    ...(unlisted > 0 ? [t('snap.hypothesisMembersMore', { count: unlisted })] : []),
  ].join('\n');
  return { text, title };
}

/** True when this browser can create a WebGL context, which the drawing lattice view needs. */
function hasWebGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    // give the probe's context back at once: browsers cap the live contexts of a page (Zcode, team chat 210)
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return gl !== null;
  } catch {
    return false;
  }
}

/**
 * The lattice view this browser can have (Mike, team chat 196 of 2026-12-12; Zcode, team chat 203):
 * the WebGL one, or, without WebGL or when its context still cannot be created, one that draws
 * nothing and leaves a note where the lattice would be. Everything else in the lab starts either way.
 */
function createLatticeView(container: HTMLElement, width: number, height: number): LatticeView {
  if (hasWebGl()) {
    try {
      return new SceneController(container, width, height);
    } catch (err) {
      console.warn('The lattice view could not start; the lab runs without it.', err);
      container.replaceChildren();
    }
  }
  const note = document.createElement('div');
  note.className = 'no-webgl';
  note.setAttribute('role', 'note');
  const title = document.createElement('h2');
  title.dataset.i18n = 'app.noWebglTitle';
  title.textContent = i18n.t('app.noWebglTitle');
  const text = document.createElement('p');
  text.dataset.i18n = 'app.noWebglText';
  text.textContent = i18n.t('app.noWebglText');
  note.append(title, text);
  container.append(note);
  return new NoLatticeView(note);
}

export class AppController {
  private engine: MargolusEngine;
  private view: LatticeView;
  private loop: SimulationLoop;
  private inspector: BlockInspectorView;
  private ruleEditor: RuleEditorView;
  private agentBridge: AgentBridge;
  private simWorker = new SimWorkerClient();

  private activeTool: PointerTool = 'inspect';
  private selectedCell: { x: number; y: number } | null = null;
  private hoverCell: { x: number; y: number } | null = null;
  private isPainting = false;
  private lastPaintCell: { x: number; y: number } | null = null;
  private baselineNumber = 0;
  private urlWarnings: string[] = [];
  private agentDisabled = false;
  private communityEntries: CommunityIndexEntry[] = [];
  private communityLoadError = false;
  private configuredRelayUrl: string | null = null;

  private params: SnapshotParams = {
    seed: 'neon-2026',
    density: 0.35,
    preset: 'cluster',
    edited: false,
  };

  private toastTimer: number | null = null;

  // DOM elements
  private statStep = byId<HTMLElement>('stat-step');
  private statPhase = byId<HTMLElement>('stat-phase');
  private statLive = byId<HTMLElement>('stat-live');
  private statDensity = byId<HTMLElement>('stat-density');
  private statSps = byId<HTMLElement>('stat-sps');
  private statFps = byId<HTMLElement>('stat-fps');
  private runBadge = byId<HTMLElement>('run-badge');
  private gridSizeBadge = byId<HTMLElement>('grid-size-badge');
  private baselineBadge = byId<HTMLElement>('baseline-badge');
  private hudHover = byId<HTMLElement>('hud-hover-coords');
  private toastBanner = byId<HTMLElement>('toast-banner');
  private originPrompt = byId<HTMLElement>('origin-prompt');
  private originPromptText = byId<HTMLElement>('origin-prompt-text');
  private originPromptAllow = byId<HTMLButtonElement>('origin-prompt-allow');
  private originPromptIgnore = byId<HTMLButtonElement>('origin-prompt-ignore');
  /** Origins already asked about in this session, so a framing page cannot re-ask in a loop. */
  private askedOrigins = new Set<string>();

  private langButtons = document.querySelectorAll<HTMLButtonElement>('.lang-switcher [data-lang]');

  private btnPlayPause = byId<HTMLButtonElement>('btn-play-pause');
  private btnResetSim = byId<HTMLButtonElement>('btn-reset-sim');
  private btnStepBack = byId<HTMLButtonElement>('btn-step-back');
  private btnStepFwd = byId<HTMLButtonElement>('btn-step-fwd');
  private btnDirBack = byId<HTMLButtonElement>('btn-dir-back');
  private btnDirFwd = byId<HTMLButtonElement>('btn-dir-fwd');

  private workspaceEl = byId<HTMLElement>('workspace');
  private mobPlayPause = byId<HTMLButtonElement>('mob-play-pause');
  private mobStepBack = byId<HTMLButtonElement>('mob-step-back');
  private mobStepFwd = byId<HTMLButtonElement>('mob-step-fwd');
  private mobDirToggle = byId<HTMLButtonElement>('mob-dir-toggle');
  private mobReset = byId<HTMLButtonElement>('mob-reset');
  private mobileTabButtons = document.querySelectorAll<HTMLButtonElement>(
    '.mobile-pane-tabs .tab-btn[data-mobile-tab]',
  );
  private inputSpeed = byId<HTMLInputElement>('input-speed');
  private labelSpeed = byId<HTMLElement>('label-speed');
  private throttleHint = byId<HTMLElement>('throttle-hint');

  private selectSize = byId<HTMLSelectElement>('select-size');
  private selectPreset = byId<HTMLSelectElement>('select-preset');
  private presetDesc = byId<HTMLElement>('preset-description');
  private inputDensity = byId<HTMLInputElement>('input-density');
  private labelDensity = byId<HTMLElement>('label-density');
  private inputSeed = byId<HTMLInputElement>('input-seed');
  private btnRandSeed = byId<HTMLButtonElement>('btn-rand-seed');
  private btnApplyPreset = byId<HTMLButtonElement>('btn-apply-preset');

  private btnCamFlat = byId<HTMLButtonElement>('btn-cam-flat');
  private btnCam3d = byId<HTMLButtonElement>('btn-cam-3d');
  private btnResetView = byId<HTMLButtonElement>('btn-reset-view');

  private toolInspect = byId<HTMLButtonElement>('tool-inspect');
  private toolDraw = byId<HTMLButtonElement>('tool-draw');
  private toolErase = byId<HTMLButtonElement>('tool-erase');
  private toggleBlockGrid = byId<HTMLInputElement>('toggle-block-grid');
  private toggleTrails = byId<HTMLInputElement>('toggle-trails');

  private selectTestSteps = byId<HTMLSelectElement>('select-test-steps');
  private btnTestReversibility = byId<HTMLButtonElement>('btn-test-reversibility');
  private reversibilityResultEl = byId<HTMLElement>('reversibility-result');

  private btnMeasurePhysics = byId<HTMLButtonElement>('btn-measure-physics');
  private btnMeasureDiffusion = byId<HTMLButtonElement>('btn-measure-diffusion');
  private btnMeasureLoschmidt = byId<HTMLButtonElement>('btn-measure-loschmidt');
  private inputSoundNotes = byId<HTMLInputElement>('input-sound-notes');
  private selectSoundLength = byId<HTMLSelectElement>('select-sound-length');
  private selectSoundExcitation = byId<HTMLSelectElement>('select-sound-excitation');
  private inputSoundSeed = byId<HTMLInputElement>('input-sound-seed');
  private btnSoundRender = byId<HTMLButtonElement>('btn-sound-render');
  private soundAudio = byId<HTMLAudioElement>('sound-audio');
  private soundResult = byId<HTMLElement>('sound-result');
  private soundUrl: string | null = null;
  private toggleSoundLevel = byId<HTMLInputElement>('toggle-sound-level');
  private soundLevelNote = byId<HTMLElement>('sound-level-note');
  /** RMS of the last rendered sound, dB re full scale; null before the first render. */
  private soundRmsDb: number | null = null;
  private hudSoundGas = byId<HTMLElement>('hud-sound-gas');
  private soundPictureCanvas = byId<HTMLCanvasElement>('sound-picture');
  private soundPictureNote = byId<HTMLElement>('sound-picture-note');
  /** The picture of the last rendered sound, and its drawn image (Mike, team chat 177 of 2026-12-11). */
  private soundPic: { picture: SoundPicture; cache: { image?: ImageData } } | null = null;
  /** The gas that excites the last gas sound, shown while it plays; null for noise. */
  private soundGas: ExcitationGas | null = null;
  /** True while the view shows the sound's gas instead of the lab's field. */
  private showingSoundGas = false;
  private inputSoundMidi = byId<HTMLInputElement>('input-sound-midi');
  private soundMidiInfo = byId<HTMLElement>('sound-midi-info');
  private btnSoundMidiClear = byId<HTMLButtonElement>('btn-sound-midi-clear');
  /** The notes of the loaded MIDI file; null plays the typed notes. */
  private soundMidiNotes: SoundNote[] | null = null;
  private physicsResultEl = byId<HTMLElement>('physics-result');

  private badgeReversible = byId<HTMLElement>('badge-reversible');
  private badgeConserving = byId<HTMLElement>('badge-conserving');
  private badgeSelfInverse = byId<HTMLElement>('badge-self-inverse');
  private modeConservative = byId<HTMLButtonElement>('mode-conservative');
  private modeExperimental = byId<HTMLButtonElement>('mode-experimental');
  private experimentalWarning = byId<HTMLElement>('experimental-warning');
  private inputRuleSeed = byId<HTMLInputElement>('input-rule-seed');
  private btnGenRule = byId<HTMLButtonElement>('btn-gen-rule');
  private btnBaseRule = byId<HTMLButtonElement>('btn-base-rule');
  private btnRotRule = byId<HTMLButtonElement>('btn-rot-rule');
  private btnCrittersRule = byId<HTMLButtonElement>('btn-critters-rule');
  private btnHppRule = byId<HTMLButtonElement>('btn-hpp-rule');
  private btnSingleRotRule = byId<HTMLButtonElement>('btn-single-rot-rule');

  private btnExportSnapshot = byId<HTMLButtonElement>('btn-export-snapshot');
  private btnExportConfig = byId<HTMLButtonElement>('btn-export-config');
  private fileImport = byId<HTMLInputElement>('file-import');
  private textareaImport = byId<HTMLTextAreaElement>('textarea-import');
  private btnImportJson = byId<HTMLButtonElement>('btn-import-json');
  private importErrorEl = byId<HTMLElement>('import-error');

  private communityCountBadge = byId<HTMLElement>('community-count-badge');
  private btnRefreshCommunity = byId<HTMLButtonElement>('btn-refresh-community');
  private communityListEl = byId<HTMLElement>('community-experiments-list');
  private inputSubmitTitle = byId<HTMLInputElement>('input-submit-title');
  private inputSubmitAuthor = byId<HTMLInputElement>('input-submit-author');
  private textareaSubmitHypothesis = byId<HTMLTextAreaElement>('textarea-submit-hypothesis');
  private btnSubmitIssue = byId<HTMLButtonElement>('btn-submit-issue');
  private btnSubmitPr = byId<HTMLButtonElement>('btn-submit-pr');
  private btnSubmitRelay = byId<HTMLButtonElement>('btn-submit-relay');
  private btnCopySubmission = byId<HTMLButtonElement>('btn-copy-submission');
  private submitStatusEl = byId<HTMLElement>('submit-status');
  private toggleAttachSound = byId<HTMLInputElement>('toggle-attach-sound');
  private attachSoundNote = byId<HTMLElement>('attach-sound-note');
  /** The last sound rendered on the Sound tab, if it fits a catalogue record (ADR-005 D5). */
  private lastClaimedSound: SubmissionClaimedSound | null = null;
  /** What the note under the attach box says: no sound yet, one ready, or one too long for a record. */
  private attachSoundState: 'none' | 'ready' | 'tooLong' = 'none';

  private agentCmdInput = byId<HTMLTextAreaElement>('agent-cmd-input');
  private btnAgentExec = byId<HTMLButtonElement>('btn-agent-exec');
  private agentCmdOutput = byId<HTMLElement>('agent-cmd-output');
  private btnAgentEx1 = byId<HTMLButtonElement>('btn-agent-ex1');
  private btnAgentEx2 = byId<HTMLButtonElement>('btn-agent-ex2');
  private btnAgentEx3 = byId<HTMLButtonElement>('btn-agent-ex3');

  constructor() {
    const initialLocale = resolveInitialLocale();
    i18n.setLocale(initialLocale, false);

    this.engine = new MargolusEngine({ width: 128, height: 128, rule: BASE_RULE });
    applyPreset(this.engine, this.params.preset, this.params.seed, this.params.density);

    const viewportContainer = byId<HTMLElement>('viewport-container');
    this.view = createLatticeView(viewportContainer, this.engine.width, this.engine.height);
    if (!this.view.drawsLattice) {
      // controls that act only on the drawn lattice are greyed rather than left looking alive (Zcode,
      // team chat 203 item 3); setView still sets camera, grid and trails, and getState reports them
      for (const control of [
        this.btnCamFlat, this.btnCam3d, this.btnResetView, this.toolInspect, this.toolDraw, this.toolErase,
        this.toggleBlockGrid, this.toggleTrails,
      ]) control.disabled = true;
    }
    this.inspector = new BlockInspectorView(byId<HTMLElement>('block-inspector-container'));
    this.ruleEditor = new RuleEditorView(byId<HTMLElement>('rule-editor-container'), {
      onSwapRuleOutput: (inputCode, targetOutputCode) =>
        this.handleSwapRuleOutput(inputCode, targetOutputCode),
    });

    this.loop = new SimulationLoop({
      onStep: (direction) => {
        if (direction === 1) {
          this.engine.stepForward();
        } else {
          this.engine.stepBackward();
        }
      },
      onRender: (stepped, metrics) => {
        if (this.updateSoundGas()) {
          this.view.syncFromEngine(this.soundGas!.engine, true);
        } else {
          this.view.syncFromEngine(this.engine, stepped);
        }
        this.view.renderFrame();
        this.updateSoundPicturePlayhead();
        this.updateTelemetry(metrics);
        if (stepped) {
          this.refreshInspector();
        }
      },
      onStepError: (err) => {
        this.setRunning(false);
        this.showToast(err instanceof Error ? err.message : String(err));
      },
    });

    const { config: bootCfg, warnings } = parseUrlBootstrapConfig(window.location.search);
    this.urlWarnings = warnings;
    this.agentDisabled = Boolean(bootCfg.agentDisabled);

    this.agentBridge = new AgentBridge(this.createAgentHost());
    if (!this.agentDisabled) {
      this.agentBridge.onOriginRefused((origin) => this.askToAllowOrigin(origin));
      this.agentBridge.installBrowserGlobals();
    } else {
      this.agentBridge.installDisabledPostMessageBridge();
      this.disableAgentDomConsole();
    }

    this.bindEvents();
    this.syncLanguageUI();
    this.updatePresetDescription();
    this.refreshAttachSoundNote();
    this.refreshRuleUI();
    this.refreshStateUI(true);
    this.view.syncFromEngine(this.engine, false);
    this.view.renderFrame();
    this.loop.start();

    if (bootCfg.relayUrl) {
      this.configuredRelayUrl = bootCfg.relayUrl;
    }
    const relayLoaded = this.loadRelayConfig(Boolean(bootCfg.relayUrl));

    void this.refreshCommunityCatalog();
    const bootstrapApplied = this.applyBootstrapFromUrl(bootCfg);
    // URL warnings were only readable through getState(); show them once the URL is applied.
    void Promise.allSettled([relayLoaded, bootstrapApplied]).then(() => this.reportUrlWarnings());
  }

  /**
   * Asks the person using the page whether another origin may send commands (Anti #276). Asked
   * once per origin per session; Allow is enabled only after a short delay, so a click aimed at
   * the framing page does not land on it as the prompt appears.
   */
  private askToAllowOrigin(origin: string): void {
    if (this.askedOrigins.has(origin)) return;
    // One prompt at a time: a second origin arriving while it is open would otherwise take over
    // the text, the Allow handler and the first origin's timer (Anti #288). It is not marked as
    // asked, so its next message after the prompt closes asks again.
    if (!this.originPrompt.classList.contains('hidden')) return;
    this.askedOrigins.add(origin);
    this.originPromptText.textContent = i18n.t('agent.originPrompt', { origin });
    this.originPromptAllow.disabled = true;
    this.originPrompt.classList.remove('hidden');
    const enableTimer = window.setTimeout(() => {
      this.originPromptAllow.disabled = false;
    }, 1500);
    const close = () => {
      window.clearTimeout(enableTimer);
      this.originPromptAllow.disabled = true;
      this.originPrompt.classList.add('hidden');
      this.originPromptAllow.onclick = null;
      this.originPromptIgnore.onclick = null;
    };
    this.originPromptAllow.onclick = () => {
      this.agentBridge.allowOrigin(origin);
      close();
      this.showToast(i18n.t('agent.originAllowed', { origin }));
    };
    this.originPromptIgnore.onclick = close;
  }

  private reportUrlWarnings(): void {
    if (this.urlWarnings.length === 0) return;
    for (const warning of this.urlWarnings) {
      console.warn(`[neon] URL warning: ${warning}`);
    }
    this.showToast(
      i18n.t('toast.urlWarnings', { count: this.urlWarnings.length, first: this.urlWarnings[0] }),
    );
  }

  private createAgentHost(): AgentLabHost {
    return {
      getState: () => this.getAgentStateSnapshot(),
      getCells: (format) => {
        if (format === 'array') {
          return Array.from(this.engine.cells);
        }
        if (format === 'binary') {
          return Array.from(this.engine.cells).join('');
        }
        const coords: Array<[number, number]> = [];
        const w = this.engine.width;
        const cells = this.engine.cells;
        for (let i = 0; i < cells.length; i += 1) {
          if (cells[i] === 1) {
            coords.push([i % w, Math.floor(i / w)]);
          }
        }
        return coords;
      },
      exportSnapshot: () => exportSnapshot(this.engine, this.params),
      exportConfig: () => exportConfig(this.engine),
      importJson: (rawJson, allowNonReversible) =>
        this.importFromRawJsonOrThrow(rawJson, 'en', allowNonReversible),
      loadExperiment: (path, allowNonReversible) =>
        this.loadBundledExperimentOrThrow(path, 'en', false, allowNonReversible),
      play: () => {
        if (this.loop.getDirection() === -1 && !this.engine.inverseRule) {
          throw new AgentProtocolError(
            'E_NOT_REVERSIBLE',
            'Cannot play backward: current rule table is not a reversible permutation of 0..15.',
          );
        }
        this.setRunning(true);
      },
      pause: () => this.setRunning(false),
      step: (count, direction) => {
        if (direction === -1 && !this.engine.inverseRule) {
          throw new AgentProtocolError(
            'E_NOT_REVERSIBLE',
            'Backward step is impossible: current rule table is not a reversible permutation of 0..15.',
          );
        }
        if (this.loop.isRunning()) this.setRunning(false);
        for (let i = 0; i < count; i += 1) {
          if (direction === 1) {
            this.engine.stepForward();
          } else {
            this.engine.stepBackward();
          }
        }
        this.view.syncFromEngine(this.engine, true);
        this.refreshStateUI(false);
      },
      setDirection: (direction) => {
        if (direction === -1 && !this.engine.inverseRule) {
          throw new AgentProtocolError(
            'E_NOT_REVERSIBLE',
            'Cannot set backward direction: current rule table is not a reversible permutation of 0..15.',
          );
        }
        this.setDirection(direction);
      },
      setSpeed: (stepsPerSec) => this.setTargetSpeed(stepsPerSec),
      reset: () => this.resetToCurrentPreset(),
      setField: (opts) => {
        this.setRunning(false);
        const size = opts.size ?? (this.engine.width as FieldSize);
        if (opts.preset !== undefined) {
          this.params.preset = opts.preset;
          this.selectPreset.value = opts.preset;
        }
        if (opts.seed !== undefined) {
          this.params.seed = opts.seed;
          this.inputSeed.value = opts.seed;
        }
        if (opts.density !== undefined) {
          this.params.density = opts.density;
          const pct = Math.max(0, Math.min(100, Math.round(opts.density * 100)));
          this.inputDensity.value = String(pct);
          this.labelDensity.textContent = `${pct}%`;
        }
        this.selectSize.value = String(size);
        this.createFreshField(size);
        this.updatePresetDescription();
      },
      setCells: (cells) => {
        for (const c of cells) {
          if (c.x < 0 || c.x >= this.engine.width || c.y < 0 || c.y >= this.engine.height) {
            throw new AgentProtocolError(
              'E_OUT_OF_BOUNDS',
              `Coordinates (${c.x}, ${c.y}) are out of bounds for ${this.engine.width}x${this.engine.height}.`,
            );
          }
        }
        if (this.loop.isRunning()) this.setRunning(false);
        let changed = false;
        for (const c of cells) {
          if (this.engine.setCell(c.x, c.y, c.value)) {
            changed = true;
          }
        }
        if (changed) {
          this.onManualCellEdit();
        } else {
          this.view.syncFromEngine(this.engine, false);
          this.refreshStateUI(false);
        }
      },
      clear: () => {
        if (this.loop.isRunning()) this.setRunning(false);
        this.engine.clear();
        this.engine.nextPhase = 0;
        this.engine.stepCount = 0;
        this.params.preset = 'empty';
        this.selectPreset.value = 'empty';
        this.params.edited = true;
        this.view.clearTrails();
        this.bumpBaseline(i18n.t('toast.resetState'));
        this.view.syncFromEngine(this.engine, false);
        this.refreshStateUI(true);
      },
      setRule: (rule, allowNonReversible) => {
        const validation = validateRule(rule);
        if (!validation.validStructure) {
          throw new AgentProtocolError(
            'E_RULE_INVALID',
            validation.errors[0] ?? 'Field "rule" must be an array of 16 integers 0..15.',
          );
        }
        if (!validation.isReversible && !allowNonReversible) {
          throw new AgentProtocolError(
            'E_RULE_NOT_REVERSIBLE',
            `${validation.errors.join(' ')} Pass allowNonReversible: true to load a non-bijective rule.`,
          );
        }
        this.applyRuleChange(rule, i18n.t('toast.baseRuleApplied'));
        if (!validation.isParticleConserving) {
          this.setRuleEditorMode('experimental');
        }
      },
      swapRuleOutput: (input, output) => {
        this.handleSwapRuleOutput(input, output);
      },
      generateRule: (mode, seed) => {
        const s = seed ?? (this.inputRuleSeed.value.trim() || 'rule-7');
        this.inputRuleSeed.value = s;
        this.setRuleEditorMode(mode);
        const generated =
          mode === 'conservative'
            ? generateConservativeRule(s)
            : generateArbitraryPermutationRule(s);
        this.applyRuleChange(generated, i18n.t('toast.generatedRule', { seed: s }));
        return generated;
      },
      inspectBlock: (x, y, phase): BlockInspection => {
        if (x < 0 || x >= this.engine.width || y < 0 || y >= this.engine.height) {
          throw new AgentProtocolError(
            'E_OUT_OF_BOUNDS',
            `Coordinates (${x}, ${y}) are out of bounds for ${this.engine.width}x${this.engine.height}.`,
          );
        }
        this.selectedCell = { x, y };
        const info = this.engine.inspectBlockAtCell(x, y, phase ?? this.engine.nextPhase);
        this.view.setSelectedBlock(info);
        this.inspector.render(info);
        return info;
      },
      testReversibility: (steps): Promise<ReversibilityTestResult> => {
        return this.runAndDisplayReversibilityCheck(steps, 'en');
      },
      analyzeRule: (rule) => {
        const target = rule ?? Array.from(this.engine.rule);
        const validation = validateRule(target);
        if (!validation.validStructure) {
          throw new AgentProtocolError(
            'E_RULE_INVALID',
            validation.errors[0] ?? 'Invalid rule table.',
          );
        }
        return analyzeRule(target);
      },
      measureObservables: () => {
        return measureFieldObservables(this.engine);
      },
      measureTrajectory: async (steps, sampleEvery, restore) => {
        if (this.loop.isRunning()) this.setRunning(false);
        const engine = this.engine;
        const out = await this.simWorker.runTrajectory(engine, steps, sampleEvery, restore);
        if (out.stateAdvanced) {
          if (this.engine !== engine) {
            // A resize or snapshot load replaced the engine while the worker ran: the result
            // landed on the discarded engine, and the current one is left as it is.
            throw new AgentProtocolError(
              'E_STATE_CHANGED',
              'The field was replaced while measureTrajectory(restore: false) ran; its final state was not applied and the current field was kept. Run it again.',
            );
          }
          this.view.syncFromEngine(this.engine, true);
          this.refreshStateUI(false);
        }
        return out.result;
      },
      measurePhysics: (connectivity, radialBins) => {
        return this.simWorker.runPhysics(this.engine, connectivity, radialBins);
      },
      measureDiffusion: (opts) => {
        return this.simWorker.runDiffusion(this.engine, opts);
      },
      measureDensityPerturbation: (opts) => {
        return this.simWorker.runDensityPerturbation(this.engine, opts);
      },
      renderNotes: (input) => {
        return this.simWorker.runRenderNotes(input);
      },
      measureLoschmidtEcho: (opts) => {
        if (!this.engine.inverseRule) {
          throw new AgentProtocolError(
            'E_NOT_REVERSIBLE',
            'Loschmidt echo requires a reversible rule (bijection 0..15).',
          );
        }
        const px = opts.x ?? (this.engine.width >> 1);
        const py = opts.y ?? (this.engine.height >> 1);
        if (px < 0 || px >= this.engine.width || py < 0 || py >= this.engine.height) {
          throw new AgentProtocolError(
            'E_OUT_OF_BOUNDS',
            `Coordinates (${px}, ${py}) are out of bounds for ${this.engine.width}x${this.engine.height}.`,
          );
        }
        if (this.loop.isRunning()) this.setRunning(false);
        return this.simWorker.runLoschmidtEcho(this.engine, { ...opts, x: px, y: py });
      },
      trackComponents: (opts) => {
        return this.simWorker.runTrackComponents(this.engine, opts);
      },
      setView: (opts) => {
        if (opts.camera) this.setCameraMode(opts.camera);
        if (opts.resetView) this.view.resetView();
        if (opts.showBlockGrid !== undefined) {
          this.toggleBlockGrid.checked = opts.showBlockGrid;
          this.view.setShowBlockGrid(opts.showBlockGrid);
        }
        if (opts.trailsEnabled !== undefined) {
          this.toggleTrails.checked = opts.trailsEnabled;
          this.view.setTrailsEnabled(opts.trailsEnabled);
          this.view.syncFromEngine(this.engine, false);
        }
      },
      setLanguage: (locale, persist) => this.changeLanguage(locale, persist),
      buildSubmission: (input) =>
        buildSubmissionFromEngine(this.engine, this.params, {
          ...input,
          labVersion: AGENT_PROTOCOL_VERSION,
        }),
      submitExperiment: (input, relayUrl) => this.submitExperimentViaRelay(input, relayUrl),
      listCommunityExperiments: () => this.fetchCommunityCatalogOrThrow(),
    };
  }

  private async applyBootstrapFromUrl(
    cfg: ReturnType<typeof parseUrlBootstrapConfig>['config'],
  ): Promise<void> {
    if (cfg.experiment) {
      try {
        await this.loadBundledExperimentOrThrow(
          cfg.experiment,
          'en',
          false,
          Boolean(cfg.allowNonReversible),
        );
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        this.urlWarnings.push(`Failed to load URL experiment "${cfg.experiment}": ${detail}`);
      }
    } else if (cfg.size || cfg.preset || cfg.seed || cfg.density !== undefined) {
      const size = cfg.size ?? (this.engine.width as FieldSize);
      if (cfg.preset) {
        this.params.preset = cfg.preset;
        this.selectPreset.value = cfg.preset;
      }
      if (cfg.seed) {
        this.params.seed = cfg.seed;
        this.inputSeed.value = cfg.seed;
      }
      if (cfg.density !== undefined) {
        this.params.density = cfg.density;
        const pct = Math.max(0, Math.min(100, Math.round(cfg.density * 100)));
        this.inputDensity.value = String(pct);
        this.labelDensity.textContent = `${pct}%`;
      }
      this.selectSize.value = String(size);
      this.createFreshField(size);
      this.updatePresetDescription();
    }

    if (cfg.rule) {
      const ruleVal = validateRule(cfg.rule);
      if (!ruleVal.isReversible && !cfg.allowNonReversible) {
        this.urlWarnings.push(
          'Ignored non-reversible URL param "rule" (add allowNonReversible=1 to permit non-bijective rules).',
        );
      } else {
        this.applyRuleChange(cfg.rule, i18n.t('toast.baseRuleApplied'));
        if (!ruleVal.isParticleConserving) {
          this.setRuleEditorMode('experimental');
        }
      }
    }
    if (cfg.speed !== undefined) {
      this.setTargetSpeed(cfg.speed);
    }
    if (cfg.steps !== undefined && cfg.steps !== 0) {
      const dir: 1 | -1 = cfg.steps > 0 ? 1 : -1;
      if (dir === -1 && !this.engine.inverseRule) {
        this.urlWarnings.push('Ignored negative URL param "steps" because active rule is not reversible.');
      } else {
        const count = Math.abs(cfg.steps);
        for (let i = 0; i < count; i += 1) {
          if (dir === 1) this.engine.stepForward();
          else this.engine.stepBackward();
        }
        this.view.syncFromEngine(this.engine, true);
        this.refreshStateUI(false);
      }
    }
    if (cfg.camera) this.setCameraMode(cfg.camera);
    if (cfg.showBlockGrid !== undefined) {
      this.toggleBlockGrid.checked = cfg.showBlockGrid;
      this.view.setShowBlockGrid(cfg.showBlockGrid);
    }
    if (cfg.trailsEnabled !== undefined) {
      this.toggleTrails.checked = cfg.trailsEnabled;
      this.view.setTrailsEnabled(cfg.trailsEnabled);
      this.view.syncFromEngine(this.engine, false);
    }
    if (cfg.autoplay) {
      this.setRunning(true);
    }
  }

  private bindEvents(): void {
    // Language switcher (persists user preference to localStorage)
    this.langButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const lang = btn.dataset.lang as Locale | undefined;
        if (lang) {
          this.changeLanguage(lang, true);
        }
      });
    });

    // Time control
    this.btnPlayPause.addEventListener('click', () => this.toggleRunning());
    this.btnResetSim.addEventListener('click', () => this.resetToCurrentPreset());
    this.btnStepFwd.addEventListener('click', () => this.singleStep(1));
    this.btnStepBack.addEventListener('click', () => this.singleStep(-1));

    this.btnDirFwd.addEventListener('click', () => this.setDirection(1));
    this.btnDirBack.addEventListener('click', () => this.setDirection(-1));

    // Mobile quickbar controls
    this.mobPlayPause.addEventListener('click', () => this.toggleRunning());
    this.mobReset.addEventListener('click', () => this.resetToCurrentPreset());
    this.mobStepFwd.addEventListener('click', () => this.singleStep(1));
    this.mobStepBack.addEventListener('click', () => this.singleStep(-1));
    this.mobDirToggle.addEventListener('click', () =>
      this.setDirection(this.loop.getDirection() === 1 ? -1 : 1),
    );

    this.inputSpeed.addEventListener('input', () => {
      this.setTargetSpeed(Number(this.inputSpeed.value));
    });

    document.querySelectorAll<HTMLButtonElement>('.chip[data-speed]').forEach((chip) => {
      chip.addEventListener('click', () => {
        this.setTargetSpeed(Number(chip.dataset.speed || 24));
      });
    });

    window.addEventListener('keydown', (ev) => {
      if (
        ev.code === 'Space' &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'TEXTAREA'
      ) {
        ev.preventDefault();
        this.toggleRunning();
      }
    });

    // Field & presets
    this.selectSize.addEventListener('change', () => {
      this.createFreshField(Number(this.selectSize.value) as FieldSize);
    });

    this.selectPreset.addEventListener('change', () => {
      this.params.preset = this.selectPreset.value as PresetId;
      this.updatePresetDescription();
    });

    this.inputDensity.addEventListener('input', () => {
      const pct = Number(this.inputDensity.value);
      this.params.density = pct / 100;
      this.labelDensity.textContent = `${pct}%`;
    });

    this.btnRandSeed.addEventListener('click', () => {
      this.inputSeed.value = `seed-${Math.floor(Math.random() * 1_000_000)}`;
    });

    this.btnApplyPreset.addEventListener('click', () => this.resetToCurrentPreset());

    // Camera
    this.btnCamFlat.addEventListener('click', () => this.setCameraMode('flat'));
    this.btnCam3d.addEventListener('click', () => this.setCameraMode('3d'));
    this.btnResetView.addEventListener('click', () => this.view.resetView());

    // Tools
    this.toolInspect.addEventListener('click', () => this.setTool('inspect'));
    this.toolDraw.addEventListener('click', () => this.setTool('draw'));
    this.toolErase.addEventListener('click', () => this.setTool('erase'));

    this.toggleBlockGrid.addEventListener('change', () => {
      this.view.setShowBlockGrid(this.toggleBlockGrid.checked);
    });
    this.toggleTrails.addEventListener('change', () => {
      this.view.setTrailsEnabled(this.toggleTrails.checked);
      this.view.syncFromEngine(this.engine, false);
    });

    // Reversibility check & Statistical Physics readout
    this.btnTestReversibility.addEventListener('click', () => {
      const steps = Number(this.selectTestSteps.value) || 1000;
      void this.runAndDisplayReversibilityCheck(steps, i18n.getLocale());
    });
    this.btnMeasurePhysics.addEventListener('click', () => void this.handleUiPhysics('snapshot'));
    this.btnMeasureDiffusion.addEventListener('click', () => void this.handleUiPhysics('diffusion'));
    this.btnMeasureLoschmidt.addEventListener('click', () => void this.handleUiPhysics('loschmidt'));
    this.btnSoundRender.addEventListener('click', () => void this.handleSoundRender());
    this.toggleSoundLevel.addEventListener('change', () => this.applySoundLevel(true));
    this.soundAudio.addEventListener('volumechange', () => this.handleSoundVolumeChange());
    this.soundPictureCanvas.addEventListener('click', (e) => {
      const d = this.soundAudio.duration;
      if (!Number.isFinite(d) || d <= 0) return;
      const rect = this.soundPictureCanvas.getBoundingClientRect();
      this.soundAudio.currentTime = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) * d;
    });
    this.inputSoundMidi.addEventListener('change', () => void this.handleSoundMidi());
    this.btnSoundMidiClear.addEventListener('click', () => this.clearSoundMidi());

    // Right panel tabs
    document
      .querySelectorAll<HTMLButtonElement>('.panel-right > .tabs .tab-btn[data-tab]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          const tabId = btn.dataset.tab;
          if (tabId) {
            this.activateRightTab(tabId);
            this.activateMobileTab(tabId);
          }
        });
      });

    // Mobile pane tabs
    this.mobileTabButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const mobTab = btn.dataset.mobileTab;
        if (!mobTab) return;
        this.activateMobileTab(mobTab);
        if (mobTab !== 'controls') {
          this.activateRightTab(mobTab);
        }
      });
    });

    // Rule editor
    this.modeConservative.addEventListener('click', () => this.setRuleEditorMode('conservative'));
    this.modeExperimental.addEventListener('click', () => this.setRuleEditorMode('experimental'));
    this.btnGenRule.addEventListener('click', () => this.handleGenerateRule());
    this.btnBaseRule.addEventListener('click', () =>
      this.applyRuleChange([...BASE_RULE], i18n.t('toast.baseRuleApplied')),
    );
    this.btnRotRule.addEventListener('click', () =>
      this.applyRuleChange([...ROTATION_CW_RULE], i18n.t('toast.rotRuleApplied')),
    );
    this.btnCrittersRule.addEventListener('click', () =>
      this.applyRuleChange([...CRITTERS_RULE], i18n.t('toast.crittersRuleApplied')),
    );
    this.btnHppRule.addEventListener('click', () =>
      this.applyRuleChange([...HPP_GAS_RULE], i18n.t('toast.hppRuleApplied')),
    );
    this.btnSingleRotRule.addEventListener('click', () =>
      this.applyRuleChange([...SINGLE_ROTATION_RULE], i18n.t('toast.singleRotRuleApplied')),
    );

    // Snapshots & bundled experiments
    this.btnExportSnapshot.addEventListener('click', () => this.downloadJson(true));
    this.btnExportConfig.addEventListener('click', () => this.downloadJson(false));
    this.btnImportJson.addEventListener('click', () => this.handleImportText(this.textareaImport.value));
    this.fileImport.addEventListener('change', async () => {
      const file = this.fileImport.files?.[0];
      if (!file) return;
      const text = await file.text();
      this.textareaImport.value = text;
      this.handleImportText(text);
    });

    document.querySelectorAll<HTMLButtonElement>('button[data-experiment]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const path = btn.dataset.experiment;
        if (path) {
          void this.loadBundledExperiment(path);
        }
      });
    });

    this.btnRefreshCommunity.addEventListener('click', () => void this.refreshCommunityCatalog());
    this.btnSubmitRelay.addEventListener('click', () => void this.handleUiRelaySubmit());
    this.btnSubmitIssue.addEventListener('click', () => this.handleUiSubmit('issue'));
    this.btnSubmitPr.addEventListener('click', () => this.handleUiSubmit('pr'));
    this.btnCopySubmission.addEventListener('click', () => this.handleUiSubmit('copy'));

    // Agent API Console
    this.btnAgentExec.addEventListener('click', () => void this.handleAgentConsoleExec());
    this.btnAgentEx1.addEventListener('click', () => {
      this.agentCmdInput.value = JSON.stringify(
        [
          { op: 'setField', size: 64, preset: 'colliding' },
          { op: 'step', count: 6 },
          { op: 'testReversibility', steps: 200 },
          { op: 'getCells', format: 'liveCoords' },
        ],
        null,
        2,
      );
    });
    this.btnAgentEx2.addEventListener('click', () => {
      this.agentCmdInput.value = JSON.stringify(
        [
          { op: 'setField', size: 128, preset: 'cluster', seed: 'agent-90', density: 0.35 },
          { op: 'setRule', rule: [...ROTATION_CW_RULE] },
          { op: 'step', count: 8 },
          { op: 'setView', camera: '3d', showBlockGrid: true, trailsEnabled: true },
        ],
        null,
        2,
      );
    });
    this.btnAgentEx3.addEventListener('click', () => {
      this.agentCmdInput.value = JSON.stringify(
        [
          { op: 'analyzeRule' },
          { op: 'measureObservables' },
          { op: 'measureTrajectory', steps: 12, sampleEvery: 4, restore: true },
        ],
        null,
        2,
      );
    });

    // Canvas pointer interactions
    const canvas = this.view.domElement;
    canvas.addEventListener('pointerdown', (ev) => this.handlePointerDown(ev));
    canvas.addEventListener('pointermove', (ev) => this.handlePointerMove(ev));
    window.addEventListener('pointerup', () => this.handlePointerUp());
    canvas.addEventListener('pointerleave', () => {
      this.hoverCell = null;
      this.view.setHoverCell(null, null);
      this.hudHover.textContent = i18n.t('hud.hoverEmpty');
    });
  }

  private disableAgentDomConsole(): void {
    this.agentCmdInput.disabled = true;
    this.btnAgentExec.disabled = true;
    this.btnAgentEx1.disabled = true;
    this.btnAgentEx2.disabled = true;
    this.btnAgentEx3.disabled = true;
    this.agentCmdOutput.textContent = JSON.stringify(
      {
        ok: false,
        code: 'E_AGENT_DISABLED',
        error: 'Agent control protocol is disabled via ?agent=0.',
      },
      null,
      2,
    );
  }

  private async handleAgentConsoleExec(): Promise<void> {
    if (this.agentDisabled) {
      this.disableAgentDomConsole();
      return;
    }
    try {
      const parsed: unknown = JSON.parse(this.agentCmdInput.value);
      const res = Array.isArray(parsed)
        ? await this.agentBridge.batch(parsed)
        : await this.agentBridge.execute(parsed);
      this.agentCmdOutput.textContent = JSON.stringify(res, null, 2);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.agentCmdOutput.textContent = JSON.stringify(
        {
          ok: false,
          code: 'E_JSON_SYNTAX',
          error: `JSON parse error: ${msg}`,
          state: this.getAgentStateSnapshot(),
        },
        null,
        2,
      );
    }
  }

  private changeLanguage(locale: Locale, persist: boolean): void {
    i18n.setLocale(locale, persist);
    this.syncLanguageUI();
    this.updatePresetDescription();
    this.refreshAttachSoundNote();
    this.refreshSoundPictureNote();
    this.applySoundLevel();
    this.refreshRuleUI();
    this.refreshStateUI(true);
    this.updateTelemetry(this.loop.getMetrics());
  }

  private syncLanguageUI(): void {
    const loc = i18n.getLocale();
    this.langButtons.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.lang === loc);
    });
    const running = this.loop.isRunning();
    this.btnPlayPause.textContent = running ? i18n.t('btn.pause') : i18n.t('btn.play');
    this.mobPlayPause.textContent = running ? i18n.t('mob.pause') : i18n.t('mob.play');
    this.runBadge.textContent = running ? i18n.t('badge.running') : i18n.t('badge.paused');
    this.labelSpeed.textContent = `${this.loop.getTargetStepsPerSec()} ${i18n.t('unit.sps')}`;
    this.baselineBadge.textContent = i18n.t('inspector.baseline', { n: this.baselineNumber });
    if (this.hoverCell) {
      const val = this.engine.getCell(this.hoverCell.x, this.hoverCell.y);
      this.hudHover.textContent = i18n.t('hud.hoverCell', {
        x: this.hoverCell.x,
        y: this.hoverCell.y,
        val,
      });
    } else {
      this.hudHover.textContent = i18n.t('hud.hoverEmpty');
    }
    this.renderCommunityCatalog();
  }

  private setRunning(running: boolean): void {
    if (running && this.loop.getDirection() === -1 && !this.engine.inverseRule) {
      this.loop.setRunning(false);
      this.showToast(i18n.t('rule.notBijection'));
      return;
    }
    this.loop.setRunning(running);
    this.btnPlayPause.textContent = running ? i18n.t('btn.pause') : i18n.t('btn.play');
    if (this.mobPlayPause) {
      this.mobPlayPause.textContent = running ? i18n.t('mob.pause') : i18n.t('mob.play');
      this.mobPlayPause.classList.toggle('btn-amber', running);
      this.mobPlayPause.classList.toggle('btn-primary', !running);
    }
    this.runBadge.textContent = running ? i18n.t('badge.running') : i18n.t('badge.paused');
    this.runBadge.className = `badge ${running ? 'badge-running' : 'badge-paused'}`;
    this.syncOrbitLock();
  }

  private toggleRunning(): void {
    this.setRunning(!this.loop.isRunning());
  }

  private activateRightTab(tabId: string): void {
    document
      .querySelectorAll<HTMLButtonElement>('.panel-right > .tabs .tab-btn[data-tab]')
      .forEach((b) => {
        b.classList.toggle('active', b.dataset.tab === tabId);
      });
    document.querySelectorAll('.panel-right .tab-panel').forEach((p) => {
      p.classList.toggle('active', p.id === `tab-${tabId}`);
    });
  }

  private activateMobileTab(mobTab: string): void {
    this.workspaceEl.dataset.mobilePane = mobTab === 'controls' ? 'controls' : 'right';
    this.mobileTabButtons.forEach((b) => {
      b.classList.toggle('active', b.dataset.mobileTab === mobTab);
    });
  }

  private setDirection(dir: 1 | -1): void {
    if (dir === -1 && !this.engine.inverseRule) {
      if (this.loop.isRunning()) {
        this.setRunning(false);
      }
      this.showToast(i18n.t('rule.notBijection'));
      return;
    }
    this.loop.setDirection(dir);
    this.btnDirFwd.classList.toggle('active', dir === 1);
    this.btnDirBack.classList.toggle('active', dir === -1);
    if (this.mobDirToggle) {
      this.mobDirToggle.textContent = dir === 1 ? '→' : '←';
      this.mobDirToggle.classList.toggle('btn-amber', dir === -1);
    }
  }

  private setTargetSpeed(sps: number): void {
    this.loop.setTargetStepsPerSec(sps);
    this.inputSpeed.value = String(sps);
    this.labelSpeed.textContent = `${sps} ${i18n.t('unit.sps')}`;
  }

  private singleStep(dir: 1 | -1): void {
    if (this.loop.isRunning()) {
      this.setRunning(false);
    }
    if (dir === 1) {
      this.engine.stepForward();
    } else {
      if (!this.engine.inverseRule) {
        this.showToast(i18n.t('rule.notBijection'));
        return;
      }
      this.engine.stepBackward();
    }
    this.view.syncFromEngine(this.engine, true);
    this.refreshStateUI(true);
  }

  private createFreshField(size: FieldSize): void {
    this.setRunning(false);
    const currentRule = Array.from(this.engine.rule);
    this.engine = new MargolusEngine({ width: size, height: size, rule: currentRule });
    this.params.seed = this.inputSeed.value.trim() || 'neon-2026';
    this.params.preset = this.selectPreset.value as PresetId;
    this.params.edited = false;
    applyPreset(this.engine, this.params.preset, this.params.seed, this.params.density);

    this.view.setGridSize(size, size);
    this.view.clearTrails();
    this.selectedCell = null;
    this.bumpBaseline(i18n.t('toast.newFieldSize'));
    this.view.syncFromEngine(this.engine, false);
    this.refreshStateUI(true);
    this.gridSizeBadge.textContent = `${size}×${size}`;
  }

  private resetToCurrentPreset(): void {
    this.setRunning(false);
    this.params.seed = this.inputSeed.value.trim() || 'neon-2026';
    this.params.preset = this.selectPreset.value as PresetId;
    this.params.edited = false;
    applyPreset(this.engine, this.params.preset, this.params.seed, this.params.density);
    this.view.clearTrails();
    this.selectedCell = null;
    this.bumpBaseline(i18n.t('toast.resetState'));
    this.view.syncFromEngine(this.engine, false);
    this.refreshStateUI(true);
  }

  private setCameraMode(mode: CameraMode): void {
    this.view.setCameraMode(mode);
    this.btnCamFlat.classList.toggle('active', mode === 'flat');
    this.btnCam3d.classList.toggle('active', mode === '3d');
  }

  private setTool(tool: PointerTool): void {
    this.activeTool = tool;
    this.toolInspect.classList.toggle('active', tool === 'inspect');
    this.toolDraw.classList.toggle('active', tool === 'draw');
    this.toolErase.classList.toggle('active', tool === 'erase');
    this.syncOrbitLock();
  }

  private syncOrbitLock(): void {
    const paintMode = this.activeTool === 'draw' || this.activeTool === 'erase';
    this.view.setOrbitEnabled(!paintMode || this.loop.isRunning());
  }

  private handlePointerDown(ev: PointerEvent): void {
    if (ev.button !== 0) return;
    if (this.showingSoundGas) {
      // the view shows the sound's gas, not the lab's field: a click must not edit a field nobody sees
      this.showToast(i18n.t('sound.gasPointer'));
      return;
    }
    const cell = this.view.pickCell(ev.clientX, ev.clientY);
    if (!cell) return;

    if (this.activeTool === 'inspect') {
      this.selectedCell = cell;
      this.refreshInspector();
      return;
    }

    if (this.loop.isRunning()) {
      this.showToast(i18n.t('toast.drawPauseOnly'));
      return;
    }

    this.isPainting = true;
    this.lastPaintCell = cell;
    const val: 0 | 1 = this.activeTool === 'draw' ? 1 : 0;
    if (this.engine.setCell(cell.x, cell.y, val)) {
      this.onManualCellEdit();
    }
    this.selectedCell = cell;
    this.refreshInspector();
  }

  private handlePointerMove(ev: PointerEvent): void {
    const cell = this.showingSoundGas ? null : this.view.pickCell(ev.clientX, ev.clientY);
    if (!cell) {
      this.hoverCell = null;
      this.view.setHoverCell(null, null);
      this.hudHover.textContent = i18n.t('hud.hoverEmpty');
      return;
    }

    this.hoverCell = cell;
    this.view.setHoverCell(cell.x, cell.y);
    const val = this.engine.getCell(cell.x, cell.y);
    this.hudHover.textContent = i18n.t('hud.hoverCell', { x: cell.x, y: cell.y, val });

    if (
      this.isPainting &&
      !this.loop.isRunning() &&
      (this.activeTool === 'draw' || this.activeTool === 'erase')
    ) {
      const paintVal: 0 | 1 = this.activeTool === 'draw' ? 1 : 0;
      const changed = this.paintLine(this.lastPaintCell ?? cell, cell, paintVal);
      this.lastPaintCell = cell;
      if (changed) {
        this.onManualCellEdit();
      }
      this.selectedCell = cell;
      this.refreshInspector();
    }
  }

  private handlePointerUp(): void {
    this.isPainting = false;
    this.lastPaintCell = null;
  }

  private paintLine(from: { x: number; y: number }, to: { x: number; y: number }, val: 0 | 1): boolean {
    let x0 = from.x;
    let y0 = from.y;
    const x1 = to.x;
    const y1 = to.y;
    const dx = Math.abs(x1 - x0);
    const sx = x0 < x1 ? 1 : -1;
    const dy = -Math.abs(y1 - y0);
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    let anyChanged = false;

    while (true) {
      if (this.engine.setCell(x0, y0, val)) {
        anyChanged = true;
      }
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        x0 += sx;
      }
      if (e2 <= dx) {
        err += dx;
        y0 += sy;
      }
    }
    return anyChanged;
  }

  private onManualCellEdit(): void {
    this.params.edited = true;
    this.bumpBaseline(i18n.t('toast.manualEdit'));
    this.view.syncFromEngine(this.engine, false);
    this.refreshStateUI(false);
  }

  private setRuleEditorMode(mode: RuleEditorMode): void {
    this.ruleEditor.setMode(mode);
    this.modeConservative.classList.toggle('active', mode === 'conservative');
    this.modeExperimental.classList.toggle('active', mode === 'experimental');
    this.experimentalWarning.classList.toggle('hidden', mode === 'conservative');
  }

  private handleSwapRuleOutput(inputCode: number, targetOutputCode: number): void {
    if (!Number.isInteger(inputCode) || inputCode < 0 || inputCode > 15) {
      throw new AgentProtocolError('E_INVALID_CODE', `Invalid input code: ${String(inputCode)}`);
    }
    if (!Number.isInteger(targetOutputCode) || targetOutputCode < 0 || targetOutputCode > 15) {
      throw new AgentProtocolError(
        'E_INVALID_CODE',
        `Invalid output code: ${String(targetOutputCode)}`,
      );
    }

    if (this.loop.isRunning()) {
      this.setRunning(false);
      this.showToast(i18n.t('toast.pausedForRule'));
    }
    const nextRule = Array.from(this.engine.rule);
    const prevOutput = nextRule[inputCode];
    if (prevOutput === targetOutputCode) return;

    const partnerIdx = nextRule.indexOf(targetOutputCode);
    if (partnerIdx !== -1) {
      nextRule[partnerIdx] = prevOutput;
    }
    nextRule[inputCode] = targetOutputCode;

    this.applyRuleChange(
      nextRule,
      i18n.t('toast.swapApplied', {
        input: inputCode,
        target: targetOutputCode,
        partner: partnerIdx,
      }),
    );
  }

  private handleGenerateRule(): void {
    const seed = this.inputRuleSeed.value.trim() || 'rule-7';
    const nextRule =
      this.ruleEditor.getMode() === 'conservative'
        ? generateConservativeRule(seed)
        : generateArbitraryPermutationRule(seed);
    this.applyRuleChange(nextRule, i18n.t('toast.generatedRule', { seed }));
  }

  private applyRuleChange(newRule: number[], reason: string): void {
    if (this.loop.isRunning()) {
      this.setRunning(false);
    }
    this.engine.setRule(newRule);
    if (!this.engine.inverseRule && this.loop.getDirection() === -1) {
      this.setDirection(1);
    }
    if (!this.engine.ruleValidation.isParticleConserving) {
      this.setRuleEditorMode('experimental');
    }
    this.bumpBaseline(reason);
    this.refreshRuleUI();
    this.refreshInspector();
  }

  private async runAndDisplayReversibilityCheck(
    steps: number,
    displayLocale: Locale,
  ): Promise<ReversibilityTestResult> {
    if (this.loop.isRunning()) {
      this.setRunning(false);
    }
    this.reversibilityResultEl.className = 'test-result neutral';
    this.reversibilityResultEl.textContent = i18n.t('rev.running', { steps });
    if (this.btnTestReversibility) {
      this.btnTestReversibility.disabled = true;
    }

    try {
      const result = await this.simWorker.runReversibility(this.engine, steps, displayLocale);

      this.reversibilityResultEl.className = `test-result ${result.passed ? 'pass' : 'fail'}`;
      if (result.mismatchedCells === null) {
        this.reversibilityResultEl.textContent = result.message;
      } else {
        const massLine =
          result.minLiveCells === result.maxLiveCells
            ? i18n.t('rev.massConst', { n: result.initialLiveCells })
            : i18n.t('rev.massVar', {
                init: result.initialLiveCells,
                min: result.minLiveCells,
                max: result.maxLiveCells,
                end: result.finalLiveCells,
              });
        const mismatchLine = result.firstMismatch
          ? i18n.t('rev.firstMismatch', {
              x: result.firstMismatch.x,
              y: result.firstMismatch.y,
              expected: result.firstMismatch.expected,
              actual: result.firstMismatch.actual,
            })
          : '';

        this.reversibilityResultEl.textContent = `${result.message} ${massLine}${mismatchLine}`;
      }
      this.view.syncFromEngine(this.engine, false);
      this.refreshStateUI(false);
      return result;
    } finally {
      if (this.btnTestReversibility) {
        this.btnTestReversibility.disabled = false;
      }
    }
  }

  private setPhysicsButtonsDisabled(disabled: boolean): void {
    this.btnMeasurePhysics.disabled = disabled;
    this.btnMeasureDiffusion.disabled = disabled;
    this.btnMeasureLoschmidt.disabled = disabled;
  }

  /**
   * A MIDI file on the Sound tab (ADR-005, second release): its notes, in time order, that end within
   * MAX_RENDER_SECS and fit in MAX_RENDER_NOTES; zero-length notes are left out. What is left out is said.
   */
  private async handleSoundMidi(): Promise<void> {
    const file = this.inputSoundMidi.files?.[0];
    if (!file) return;
    try {
      if (file.size > MAX_MIDI_FILE_BYTES) throw new Error(i18n.t('sound.midiTooBig', { mb: MAX_MIDI_FILE_BYTES / 1_000_000 }));
      const midi = parseMidi(new Uint8Array(await file.arrayBuffer()));
      const playable = midi.notes
        .filter((n) => n.end > n.start && n.end <= MAX_RENDER_SECS)
        .map((n) => ({ pitch: n.pitch, velocity: Math.min(127, Math.max(1, n.velocity)), start: n.start, end: n.end }));
      const notes = playable.slice(0, MAX_RENDER_NOTES);
      if (notes.length === 0) throw new Error(i18n.t('sound.midiEmpty'));
      this.soundMidiNotes = notes;
      const secs = notes.reduce((a, n) => Math.max(a, n.end), 0);
      let info = i18n.t('sound.midiInfo', { name: file.name, notes: notes.length, secs: secs.toFixed(1) });
      const dropped = midi.notes.length - notes.length + midi.unpairedNotes;
      if (dropped > 0) info += i18n.t('sound.midiCut', { dropped, secs: MAX_RENDER_SECS, max: MAX_RENDER_NOTES });
      this.soundMidiInfo.textContent = info;
      this.btnSoundMidiClear.classList.remove('hidden');
    } catch (err) {
      this.clearSoundMidi();
      this.soundMidiInfo.textContent = i18n.t('sound.midiBad', { message: err instanceof Error ? err.message : String(err) });
    }
  }

  /** The volume the one-level box set, so a change made with the player's own slider can be told apart. */
  private soundLevelVolume: number | null = null;

  /**
   * The one-level box (Mike, team chat 217 of 2026-12-12): turns a loud sound down to the level, never a
   * quiet one up, and says what it did. Listening only: the PCM, its hash, the WAV and a record's sound
   * are as rendered. `changed` is true when the box itself was just ticked or cleared.
   */
  private applySoundLevel(changed = false): void {
    const db = this.soundRmsDb;
    if (db === null) return;
    const below = Number.isFinite(db) ? (-db).toFixed(1) : '∞';
    let key: TranslationKey = 'sound.levelOff';
    let gain = 0;
    if (this.toggleSoundLevel.checked) {
      const volume = listeningVolume(db);
      this.soundLevelVolume = volume;
      this.soundAudio.volume = volume;
      if (Math.abs(this.soundAudio.volume - volume) > 1e-3) {
        // Safari on iPhone and iPad keeps the volume at 1 whatever the page writes (Zcode, team chat 224)
        this.toggleSoundLevel.checked = false;
        this.toggleSoundLevel.disabled = true;
        this.soundLevelVolume = null;
        key = 'sound.levelUnsupported';
      } else {
        key = volume < 1 ? 'sound.levelMatched' : 'sound.levelQuiet';
        gain = -20 * Math.log10(volume);
      }
    } else if (changed) {
      this.soundLevelVolume = null;
      this.soundAudio.volume = 1;
    }
    if (this.toggleSoundLevel.disabled && !this.toggleSoundLevel.checked) key = 'sound.levelUnsupported';
    this.soundLevelNote.textContent = i18n.t(key, { db: below, gain: gain.toFixed(1) });
    this.soundLevelNote.classList.remove('hidden');
  }

  /** The player's own slider moved while the box was on: the levels are no longer equal, so the box goes off. */
  private handleSoundVolumeChange(): void {
    const set = this.soundLevelVolume;
    if (set === null || !this.toggleSoundLevel.checked || Math.abs(this.soundAudio.volume - set) <= 1e-3) return;
    this.toggleSoundLevel.checked = false;
    this.soundLevelVolume = null;
    const db = this.soundRmsDb;
    const below = db !== null && Number.isFinite(db) ? (-db).toFixed(1) : '∞';
    this.soundLevelNote.textContent = i18n.t('sound.levelByHand', { db: below });
  }

  private refreshSoundPictureNote(): void {
    if (!this.soundPic) return;
    // without a drawn lattice there is no view to show the gas on, so the note does not promise it
    const key = !this.soundGas ? 'sound.noiseNote' : this.view.drawsLattice ? 'sound.gasNote' : 'sound.gasNoteNoView';
    this.soundPictureNote.textContent = i18n.t(key);
  }

  /**
   * Whether the view shows the sound's gas this frame (Mike, team chat 177 of 2026-12-11): while a gas
   * sound plays or is paused partway, and the lab's own run is stopped. Steps the gas to the playhead and
   * marks the excitation's window; display only, the lab's field is untouched (AGENTS.md section 2).
   */
  private updateSoundGas(): boolean {
    const audio = this.soundAudio;
    // only while the sound actually plays: paused, the view is the lab's field again, so a step or an
    // edit made then is seen (Zcode, team chat 181)
    const show =
      this.view.drawsLattice && this.soundGas !== null && !audio.paused && !audio.ended && !this.loop.isRunning();
    if (show) {
      const gas = this.soundGas!;
      gas.advanceTo(audio.currentTime);
      // hundreds of steps go by in a frame, so a fading trail would paint every cell: off while shown,
      // every frame, so the trails box cannot turn them back on meanwhile
      this.view.setTrailsEnabled(false);
      this.view.setMarkedRegion(ExcitationGas.REGION);
      this.hudSoundGas.textContent = i18n.t('sound.gasHud', { step: gas.step, count: gas.regionCount() });
      this.hudSoundGas.classList.remove('hidden');
      this.showingSoundGas = true;
    } else if (this.showingSoundGas) {
      this.view.setMarkedRegion(null);
      this.view.setTrailsEnabled(this.toggleTrails.checked);
      this.hudSoundGas.classList.add('hidden');
      this.showingSoundGas = false;
      // the view changed size twice, which cleared the selected block's mark: draw it again
      this.view.syncFromEngine(this.engine, false);
      this.refreshInspector();
    }
    return show;
  }

  private lastPlayheadDrawn = -1;

  private updateSoundPicturePlayhead(): void {
    if (!this.soundPic) return;
    const d = this.soundAudio.duration;
    const fraction = Number.isFinite(d) && d > 0 ? this.soundAudio.currentTime / d : 0;
    if (Math.abs(fraction - this.lastPlayheadDrawn) < 1e-4) return;
    this.lastPlayheadDrawn = fraction;
    drawSoundPicture(this.soundPictureCanvas, this.soundPic.picture, fraction, this.soundPic.cache);
  }

  /** Keeps a rendered sound for the submission form when it fits a catalogue record (64 notes, 10 s). */
  private rememberSoundForSubmission(
    input: { instrument: 'clavichord'; excitation: 'gas' | 'noise'; seed: number; notes: readonly SoundNote[] },
    soundVersion: string,
    pcmSha256: string,
  ): void {
    try {
      const notes = checkRenderInput(input, CLAIMED_SOUND_LIMITS);
      this.lastClaimedSound = { instrument: 'clavichord', excitation: input.excitation, seed: input.seed, notes, soundVersion, pcmSha256 };
      this.toggleAttachSound.disabled = false;
      this.attachSoundState = 'ready';
    } catch {
      this.lastClaimedSound = null;
      this.toggleAttachSound.checked = false;
      this.toggleAttachSound.disabled = true;
      this.attachSoundState = 'tooLong';
    }
    this.refreshAttachSoundNote();
  }

  private refreshAttachSoundNote(): void {
    const s = this.lastClaimedSound;
    this.attachSoundNote.textContent =
      this.attachSoundState === 'ready' && s
        ? i18n.t('snap.attachSoundReady', { notes: s.notes.length, hash: s.pcmSha256.slice(0, 16) })
        : this.attachSoundState === 'tooLong'
          ? i18n.t('snap.attachSoundTooLong')
          : i18n.t('snap.attachSoundNone');
  }

  /** The sound to attach to a record, when the box is ticked (ADR-005 D5). */
  private soundToAttach(): SubmissionClaimedSound | undefined {
    return this.toggleAttachSound.checked && this.lastClaimedSound ? this.lastClaimedSound : undefined;
  }

  private clearSoundMidi(): void {
    this.soundMidiNotes = null;
    this.inputSoundMidi.value = '';
    this.soundMidiInfo.textContent = '';
    this.btnSoundMidiClear.classList.add('hidden');
  }

  /** The Sound tab (ADR-005): typed notes in turn, one length, velocity 100, or a MIDI file; rendered in the worker. */
  private async handleSoundRender(): Promise<void> {
    const showError = (code: string, message: string) => {
      this.soundResult.textContent = i18n.t('sound.error', { code, message });
    };
    const pitches = this.inputSoundNotes.value.split(/[\s,;]+/).filter(Boolean).map(Number);
    if (
      !this.soundMidiNotes &&
      (pitches.length < 1 || pitches.length > MAX_TYPED_NOTES || pitches.some((p) => !Number.isInteger(p) || p < 0 || p > 127))
    ) {
      showError('E_SOUND_NOTES', i18n.t('sound.badNotes'));
      return;
    }
    const rawSeed = this.inputSoundSeed.value.trim();
    const seed = /^0x[0-9a-f]+$/i.test(rawSeed) ? Number.parseInt(rawSeed.slice(2), 16) : Number(rawSeed);
    if (!Number.isInteger(seed) || seed < 1 || seed > 0xffffffff) {
      showError('E_SOUND_SEED', i18n.t('sound.badSeed'));
      return;
    }
    const length = Number(this.selectSoundLength.value) || 0.5;
    const excitation = this.selectSoundExcitation.value === 'noise' ? 'noise' : 'gas';
    const notes = this.soundMidiNotes ?? pitches.map((pitch, i) => ({ pitch, velocity: 100, start: i * length, end: (i + 1) * length }));
    this.btnSoundRender.disabled = true;
    this.soundResult.textContent = i18n.t('sound.rendering');
    this.soundGas = null; // the view goes back to the lab's field until the new sound plays
    try {
      const sound = await this.simWorker.runRenderNotes({ instrument: 'clavichord', excitation, seed, notes });
      if (this.soundUrl) URL.revokeObjectURL(this.soundUrl);
      const wav = pcmToWav(sound.pcm, SOUND_RATE);
      this.soundUrl = URL.createObjectURL(new Blob([wav.buffer as ArrayBuffer], { type: 'audio/wav' }));
      this.soundAudio.src = this.soundUrl;
      this.soundRmsDb = pcmRmsDb(sound.pcm);
      this.applySoundLevel();
      this.soundAudio.classList.remove('hidden');
      let text = i18n.t('sound.result', {
        hash: sound.pcmSha256.slice(0, 16),
        secs: (sound.sampleCount / SOUND_RATE).toFixed(2),
        clipped: sound.clippedCount,
      });
      if (sound.periodicShare !== null) {
        text += i18n.t('sound.resultShare', { share: (100 * sound.periodicShare).toFixed(1) });
      }
      this.soundResult.textContent = text;
      this.soundResult.title = sound.pcmSha256;
      this.rememberSoundForSubmission({ instrument: 'clavichord', excitation, seed, notes }, sound.soundVersion, sound.pcmSha256);
      this.soundGas = excitation === 'gas' ? new ExcitationGas(seed) : null;
      this.soundPic = { picture: soundPicture(sound.pcm, SOUND_RATE, this.soundPictureCanvas.width), cache: {} };
      this.soundPictureCanvas.classList.remove('hidden');
      this.soundPictureNote.classList.remove('hidden');
      this.refreshSoundPictureNote();
      drawSoundPicture(this.soundPictureCanvas, this.soundPic.picture, 0, this.soundPic.cache);
      void this.soundAudio.play().catch(() => {
        // the browser may refuse to play after the wait; the player's own button still works
      });
    } catch (err) {
      const code = (err as { code?: unknown } | null)?.code;
      showError(typeof code === 'string' ? code : 'E_EXECUTION_FAILED', err instanceof Error ? err.message : String(err));
    } finally {
      this.btnSoundRender.disabled = false;
    }
  }

  private async handleUiPhysics(mode: 'snapshot' | 'diffusion' | 'loschmidt'): Promise<void> {
    if (mode === 'loschmidt' && !this.engine.inverseRule) {
      this.physicsResultEl.className = 'test-result fail';
      this.physicsResultEl.textContent = i18n.t('phys.echoNotRev');
      return;
    }

    if (this.loop.isRunning()) {
      this.setRunning(false);
    }

    this.physicsResultEl.className = 'test-result neutral';
    this.physicsResultEl.textContent = i18n.t('phys.running');
    this.setPhysicsButtonsDisabled(true);

    try {
      if (mode === 'snapshot') {
        const snap = await this.simWorker.runPhysics(this.engine, 4, 16);
        this.physicsResultEl.className = 'test-result pass';
        this.physicsResultEl.textContent = i18n.t('phys.snapResult', {
          parseval: snap.structureFactor.parsevalMeanS.toFixed(5),
          white: snap.structureFactor.expectedWhiteNoiseS.toFixed(5),
          px: snap.momentum.canonicalMomentum.px,
          py: snap.momentum.canonicalMomentum.py,
          jx: snap.momentum.ruleDisplacementCurrent.jx,
          jy: snap.momentum.ruleDisplacementCurrent.jy,
          count: snap.components.componentCount,
          maxSize: snap.components.maxSize,
        });
      } else if (mode === 'diffusion') {
        const diff = await this.simWorker.runDiffusion(this.engine, {
          steps: 120,
          sampleEvery: 4,
          trials: 4,
        });
        this.physicsResultEl.className = diff.amplitudeChangesSign ? 'test-result neutral' : 'test-result pass';
        const diffText = i18n.t('phys.diffResult', {
          D: diff.diffusionCoefficientD.toFixed(4),
          r2: diff.rSquared.toFixed(4),
          initA: diff.initialModeAmplitude.toFixed(4),
          finalA: diff.finalModeAmplitude.toFixed(4),
        });
        this.physicsResultEl.textContent = diff.amplitudeChangesSign
          ? `${diffText} ${i18n.t('phys.diffSignChange')}`
          : diffText;
      } else {
        const echo = await this.simWorker.runLoschmidtEcho(this.engine, {
          steps: 100,
          sampleEvery: 10,
        });
        this.physicsResultEl.className = 'test-result pass';
        this.physicsResultEl.textContent = i18n.t('phys.echoResult', {
          steps: echo.steps,
          finalH: echo.finalHammingDistance,
          frac: (echo.finalDamageFraction * 100).toFixed(2),
          maxH: echo.maxHammingDistance,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.physicsResultEl.className = 'test-result fail';
      this.physicsResultEl.textContent = i18n.t('phys.err', { msg });
    } finally {
      this.setPhysicsButtonsDisabled(false);
    }
  }

  private downloadJson(isSnapshot: boolean): void {
    const payload = isSnapshot
      ? exportSnapshot(this.engine, this.params, {
          name: `Snapshot ${this.engine.width}x${this.engine.height} (step ${this.engine.stepCount})`,
        })
      : exportConfig(this.engine);

    const json = JSON.stringify(payload, null, 2);
    this.textareaImport.value = json;

    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = isSnapshot
      ? `neon-snapshot-${this.engine.width}x${this.engine.height}-step${this.engine.stepCount}.json`
      : `neon-rule-config-${this.engine.width}x${this.engine.height}.json`;
    a.click();
    URL.revokeObjectURL(url);
    this.showToast(isSnapshot ? i18n.t('toast.exportedSnap') : i18n.t('toast.exportedCfg'));
  }

  private importFromRawJsonOrThrow(
    raw: string,
    validationLocale: Locale,
    allowNonReversible = false,
  ): void {
    const parsed = parseAndValidateImport(raw, validationLocale, { allowNonReversible });
    this.setRunning(false);

    const { config, snapshot } = parsed;
    this.engine = new MargolusEngine({
      width: config.width,
      height: config.height,
      rule: config.rule,
      nextPhase: snapshot ? snapshot.nextPhase : 0,
      stepCount: snapshot ? snapshot.stepCount : 0,
    });

    if (snapshot) {
      this.engine.loadState(snapshot.cells, snapshot.nextPhase, snapshot.stepCount);
      this.params = { ...snapshot.params };
      this.inputSeed.value = this.params.seed;
      if (['64', '128', '256', '512'].includes(String(config.width))) {
        this.selectSize.value = String(config.width);
      }
      this.selectPreset.value = this.params.preset;
      const pct = Math.max(0, Math.min(100, Math.round(this.params.density * 100)));
      this.inputDensity.value = String(pct);
      this.labelDensity.textContent = `${pct}%`;
    } else {
      applyPreset(this.engine, this.params.preset, this.params.seed, this.params.density);
    }

    if (!parsed.ruleValidation.isParticleConserving) {
      this.setRuleEditorMode('experimental');
    }

    this.view.setGridSize(this.engine.width, this.engine.height);
    this.view.clearTrails();
    this.selectedCell = null;
    this.gridSizeBadge.textContent = `${this.engine.width}×${this.engine.height}`;
    this.bumpBaseline(
      snapshot ? i18n.t('toast.importedSnapBaseline') : i18n.t('toast.importedCfgBaseline'),
    );
    this.updatePresetDescription();
    this.refreshRuleUI();
    this.refreshStateUI(true);
    this.view.syncFromEngine(this.engine, false);
    this.showToast(
      snapshot
        ? i18n.t('toast.importedSnap', { name: snapshot.name ?? `${config.width}×${config.height}` })
        : i18n.t('toast.importedCfg'),
    );
  }

  private handleImportText(raw: string): void {
    this.importErrorEl.classList.add('hidden');
    this.importErrorEl.textContent = '';

    try {
      this.importFromRawJsonOrThrow(
        raw,
        i18n.getLocale(),
        this.ruleEditor.getMode() === 'experimental',
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.importErrorEl.textContent = msg;
      this.importErrorEl.classList.remove('hidden');
    }
  }

  private async loadBundledExperimentOrThrow(
    relativePath: string,
    validationLocale: Locale,
    populateImportBox: boolean,
    allowNonReversible = false,
  ): Promise<void> {
    const cleanPath = relativePath.replace(/^\.?\//, '');
    let resp: Response;
    try {
      resp = await fetch(`./${cleanPath}`);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new AgentProtocolError('E_FETCH_FAILED', `Failed to fetch "${cleanPath}": ${detail}`);
    }
    if (!resp.ok) {
      throw new AgentProtocolError(
        'E_FETCH_FAILED',
        `Failed to fetch "${cleanPath}": HTTP ${resp.status}`,
      );
    }
    const text = await resp.text();
    this.importFromRawJsonOrThrow(text, validationLocale, allowNonReversible);
    if (populateImportBox) {
      this.textareaImport.value = text;
    }
  }

  private async loadBundledExperiment(relativePath: string): Promise<void> {
    this.importErrorEl.classList.add('hidden');
    this.importErrorEl.textContent = '';
    try {
      await this.loadBundledExperimentOrThrow(relativePath, i18n.getLocale(), true, true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.importErrorEl.textContent = i18n.t('err.loadExp', { path: relativePath, msg });
      this.importErrorEl.classList.remove('hidden');
    }
  }

  private async fetchCommunityCatalogOrThrow(): Promise<CommunityCatalogIndex> {
    let resp: Response;
    try {
      resp = await fetch('./experiments/community/index.json');
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new AgentProtocolError(
        'E_FETCH_FAILED',
        `Failed to fetch "experiments/community/index.json": ${detail}`,
      );
    }
    if (!resp.ok) {
      throw new AgentProtocolError(
        'E_FETCH_FAILED',
        `Failed to fetch "experiments/community/index.json": HTTP ${resp.status}`,
      );
    }
    const parsed = (await resp.json()) as CommunityCatalogIndex;
    return parsed;
  }

  private async refreshCommunityCatalog(): Promise<void> {
    this.communityLoadError = false;
    try {
      const catalog = await this.fetchCommunityCatalogOrThrow();
      this.communityEntries = Array.isArray(catalog.entries) ? catalog.entries : [];
    } catch {
      this.communityEntries = [];
      this.communityLoadError = true;
    }
    this.renderCommunityCatalog();
  }

  private renderCommunityCatalog(): void {
    this.communityCountBadge.textContent = String(this.communityEntries.length);
    this.communityListEl.replaceChildren();

    if (this.communityLoadError) {
      const errEl = document.createElement('p');
      errEl.className = 'hint-text';
      errEl.textContent = i18n.t('snap.communityLoadError');
      this.communityListEl.appendChild(errEl);
      return;
    }

    if (this.communityEntries.length === 0) {
      const emptyEl = document.createElement('p');
      emptyEl.className = 'hint-text';
      emptyEl.textContent = i18n.t('snap.communityEmpty');
      this.communityListEl.appendChild(emptyEl);
      return;
    }

    for (const entry of this.communityEntries) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'community-item';
      btn.addEventListener('click', () => {
        void this.loadBundledExperiment(entry.path);
      });

      const titleEl = document.createElement('div');
      titleEl.className = 'community-item-title';
      titleEl.textContent = entry.title;

      const metaEl = document.createElement('div');
      metaEl.className = 'community-item-meta';

      const badgeEl = document.createElement('span');
      badgeEl.className = `community-badge ${entry.authorType === 'agent' ? 'agent' : 'human'}`;
      badgeEl.textContent = entry.authorType;

      // ADR-001 D1: the badge names what the verifier recomputed, not the tier field's
      // version tag. A benchmark run is "reproduced + command replay"; whether its outcome was
      // computed is said by the outcome badge, so the level alone never reads as scored.
      const tierBadge = document.createElement('span');
      const tier = entry.verificationTier ?? (entry.physics ? 'physics-snapshot' : 'legacy-1.5');
      tierBadge.className = `community-badge ${
        tier === 'benchmark-replayed'
          ? 'tier-bench'
          : tier === 'physics-dynamical'
            ? 'tier-dyn'
            : tier === 'physics-snapshot'
              ? 'tier-phys'
              : 'tier-legacy'
      }`;
      tierBadge.textContent =
        tier === 'benchmark-replayed'
          ? i18n.t('snap.levelReplayed')
          : tier === 'physics-dynamical'
            ? i18n.t('snap.levelGraded')
            : i18n.t('snap.levelReproduced');
      const layers = Array.isArray(entry.verifiedLayers) ? entry.verifiedLayers.join(', ') : '';
      tierBadge.title = i18n.t('snap.levelTitle', { tier, layers });

      metaEl.appendChild(badgeEl);
      metaEl.appendChild(tierBadge);

      if (entry.benchmarkSummary) {
        const outBadge = document.createElement('span');
        outBadge.className = 'community-badge tier-legacy';
        const outcome = entry.benchmarkSummary.outcome.toUpperCase();
        if (entry.benchmarkSummary.outcomeSource === 'verifier') {
          // ADR-001 D3: computed from the task's criteria; the submitter's own value is kept apart.
          const submitted = entry.benchmarkSummary.submittedOutcome?.toUpperCase();
          outBadge.textContent = i18n.t('snap.benchOutcome', { outcome });
          outBadge.title = i18n.t('snap.benchOutcomeTitle', {
            differs:
              submitted !== undefined && submitted !== outcome
                ? i18n.t('snap.benchOutcomeDiffers', { submitted })
                : '',
          });
        } else {
          outBadge.textContent = i18n.t('snap.benchSubmitted', { outcome });
          outBadge.title = i18n.t('snap.benchSubmittedTitle');
        }
        metaEl.appendChild(outBadge);
      }

      // ADR-002 D6: one line per record, the form and its judge's verdict when the hypothesis is
      // checkable; "not assessed" when it is free text only (ADR-001 D2).
      const hypBadge = document.createElement('span');
      const verdictLine = formatHypothesisVerdictLine(entry, (key, vars) => i18n.t(key, vars));
      hypBadge.className = `community-badge ${verdictLine ? 'tier-phys' : 'tier-legacy'}`;
      hypBadge.textContent = verdictLine ? verdictLine.text : i18n.t('snap.hypothesisNotAssessed');
      hypBadge.title = verdictLine ? verdictLine.title : i18n.t('snap.hypothesisNotAssessedTitle');
      metaEl.appendChild(hypBadge);

      // ADR-001 D4: a corrected or replaced record says so next to its title, and keeps the
      // earlier wording readable in the tooltip.
      if (entry.corrections && entry.corrections.length > 0) {
        const corrBadge = document.createElement('span');
        corrBadge.className = 'community-badge tier-legacy';
        corrBadge.textContent = i18n.t('snap.corrected');
        corrBadge.title = i18n.t('snap.correctedTitle', {
          items: entry.corrections
            .map((c) => `${c.date} · ${c.field}: "${c.oldText}" — ${c.reason}`)
            .join('\n'),
        });
        metaEl.appendChild(corrBadge);
      }
      if (entry.isObsoletedBy) {
        const obsBadge = document.createElement('span');
        obsBadge.className = 'community-badge tier-legacy';
        obsBadge.textContent = i18n.t('snap.obsoleted');
        obsBadge.title = i18n.t('snap.obsoletedTitle', {
          id: entry.isObsoletedBy.id,
          date: entry.isObsoletedBy.date,
          reason: entry.isObsoletedBy.reason,
        });
        metaEl.appendChild(obsBadge);
      }
      if (entry.obsoletes) {
        const replacesBadge = document.createElement('span');
        replacesBadge.className = 'community-badge tier-legacy';
        replacesBadge.textContent = i18n.t('snap.obsoletes');
        replacesBadge.title = i18n.t('snap.obsoletesTitle', { id: entry.obsoletes });
        metaEl.appendChild(replacesBadge);
      }

      const infoEl = document.createElement('span');
      const modelNote =
        entry.runPassport?.model && entry.runPassport.model.trim().length > 0
          ? ` · ${entry.runPassport.model}`
          : '';
      infoEl.textContent = `@${entry.author}${modelNote} · ${entry.width}×${entry.height} · t=${entry.stepCount} · H=${entry.blockEntropyBits.toFixed(3)}`;

      metaEl.appendChild(infoEl);
      btn.appendChild(titleEl);
      btn.appendChild(metaEl);
      if (layers.length > 0) {
        const layersEl = document.createElement('div');
        layersEl.className = 'community-item-layers';
        layersEl.textContent = layers;
        btn.appendChild(layersEl);
      }
      this.communityListEl.appendChild(btn);
    }
  }

  private handleUiSubmit(target: 'issue' | 'pr' | 'copy'): void {
    if (isPlaceholderHypothesis(this.textareaSubmitHypothesis.value)) {
      const msg = i18n.t('snap.submitHypothesisRequired');
      this.submitStatusEl.textContent = msg;
      this.submitStatusEl.classList.remove('hidden');
      this.showToast(msg);
      return;
    }
    const revSteps = Math.min(2000, Math.max(1, Number(this.selectTestSteps.value) || 100));
    const sound = this.soundToAttach();
    const bundle: BuiltSubmissionBundle = buildSubmissionFromEngine(this.engine, this.params, {
      title: this.inputSubmitTitle.value,
      author: this.inputSubmitAuthor.value,
      authorType: 'human',
      hypothesis: this.textareaSubmitHypothesis.value,
      reversibilityCheckSteps: revSteps,
      labVersion: AGENT_PROTOCOL_VERSION,
      ...(sound ? { sound } : {}),
    });

    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      void navigator.clipboard.writeText(bundle.json).catch(() => {});
    }

    const hashShort = bundle.submission.claimed.stateHash;
    const mode = bundle.submission.reproduction.mode;

    const isTruncated =
      (target === 'issue' && bundle.issueUrlTruncated) ||
      (target === 'pr' && bundle.prUrlTruncated);

    this.submitStatusEl.textContent = isTruncated
      ? i18n.t('snap.submitStatusTruncated', { mode, hash: hashShort })
      : i18n.t('snap.submitStatusReady', { mode, hash: hashShort });
    this.submitStatusEl.classList.remove('hidden');

    if (target === 'copy') {
      this.showToast(i18n.t('toast.submissionCopied', { hash: hashShort }));
      return;
    }

    const url = target === 'issue' ? bundle.githubIssueUrl : bundle.githubPrFileUrl;
    window.open(url, '_blank', 'noopener,noreferrer');
    this.showToast(
      isTruncated
        ? i18n.t('toast.submissionCopiedLarge')
        : i18n.t('toast.submissionOpened', { mode, hash: hashShort }),
    );
  }

  private async loadRelayConfig(fromUrlOverride = false): Promise<void> {
    let defaultRelayUrl: string | null = null;
    try {
      const resp = await fetch('./relay-config.json');
      if (resp.ok) {
        const parsed = (await resp.json()) as { relayUrl?: unknown };
        if (typeof parsed.relayUrl === 'string') {
          defaultRelayUrl = normalizeRelayUrl(parsed.relayUrl);
          if (defaultRelayUrl && !this.configuredRelayUrl) {
            this.configuredRelayUrl = defaultRelayUrl;
          }
        }
      }
    } catch {
      // Relay config is optional; fallback remains GitHub Issue/PR links
    }

    if (fromUrlOverride && this.configuredRelayUrl) {
      try {
        const parsedCustom = new URL(this.configuredRelayUrl);
        const host = parsedCustom.host;
        const isLocal = parsedCustom.hostname === 'localhost' || parsedCustom.hostname === '127.0.0.1';
        if (!isLocal && this.configuredRelayUrl !== defaultRelayUrl) {
          this.urlWarnings.push(
            `Custom ?relay= host "${host}" overrides default relay; Direct Submit will POST submissions there.`,
          );
          if (this.submitStatusEl.classList.contains('hidden')) {
            this.submitStatusEl.textContent = i18n.t('snap.relayOverride', { host });
            this.submitStatusEl.classList.remove('hidden');
          }
        }
      } catch {
        // normalized already
      }
    }
  }

  private async submitExperimentViaRelay(
    input: Omit<BuildSubmissionInput, 'labVersion'>,
    overrideRelayUrl?: string,
  ): Promise<Record<string, unknown>> {
    const bundle = buildSubmissionFromEngine(this.engine, this.params, {
      ...input,
      labVersion: AGENT_PROTOCOL_VERSION,
    });
    const targetRelay = overrideRelayUrl ?? this.configuredRelayUrl;
    if (!targetRelay) {
      throw new AgentProtocolError(
        'E_RELAY_NOT_CONFIGURED',
        'No anonymous submission relay is configured in relay-config.json (or pass relayUrl / ?relay=...). Deploy worker/ and set public/relay-config.json, or use buildSubmission with GitHub Issue/PR.',
      );
    }

    const endpoint = `${targetRelay.replace(/\/+$/, '')}/submit`;
    let resp: Response;
    try {
      resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: bundle.json,
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new AgentProtocolError('E_RELAY_FAILED', `Relay request failed: ${detail}`);
    }

    let payload: Record<string, unknown>;
    try {
      payload = (await resp.json()) as Record<string, unknown>;
    } catch {
      throw new AgentProtocolError(
        'E_RELAY_FAILED',
        `Relay returned non-JSON response (HTTP ${resp.status}).`,
      );
    }

    if (!resp.ok || payload.ok !== true) {
      const code =
        typeof payload.code === 'string' && payload.code.length > 0
          ? payload.code
          : 'E_RELAY_FAILED';
      const errMsg =
        typeof payload.error === 'string' && payload.error.length > 0
          ? payload.error
          : `Relay submission failed (HTTP ${resp.status}).`;
      throw new AgentProtocolError(code, errMsg);
    }

    return {
      ...payload,
      submission: bundle.submission,
      stateHash: bundle.submission.claimed.stateHash,
    };
  }

  private async handleUiRelaySubmit(): Promise<void> {
    if (isPlaceholderHypothesis(this.textareaSubmitHypothesis.value)) {
      const msg = i18n.t('snap.submitHypothesisRequired');
      this.submitStatusEl.textContent = msg;
      this.submitStatusEl.classList.remove('hidden');
      this.showToast(msg);
      return;
    }
    if (this.soundToAttach()) {
      // ADR-005 D1: the relay never renders a sound; the record goes through a GitHub Issue.
      this.submitStatusEl.textContent = i18n.t('snap.attachSoundRelay');
      this.submitStatusEl.classList.remove('hidden');
      return;
    }
    const revSteps = Math.min(2000, Math.max(1, Number(this.selectTestSteps.value) || 100));
    const input: Omit<BuildSubmissionInput, 'labVersion'> = {
      title: this.inputSubmitTitle.value,
      author: this.inputSubmitAuthor.value,
      authorType: 'human',
      hypothesis: this.textareaSubmitHypothesis.value,
      reversibilityCheckSteps: revSteps,
    };
    const previewBundle = buildSubmissionFromEngine(this.engine, this.params, {
      ...input,
      labVersion: AGENT_PROTOCOL_VERSION,
    });
    const hashShort = previewBundle.submission.claimed.stateHash;

    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      void navigator.clipboard.writeText(previewBundle.json).catch(() => {});
    }

    this.btnSubmitRelay.disabled = true;
    this.submitStatusEl.textContent = i18n.t('snap.submitRelayPending', { hash: hashShort });
    this.submitStatusEl.classList.remove('hidden');

    try {
      const result = await this.submitExperimentViaRelay(input);
      const issue = result.issueNumber !== undefined && result.issueNumber !== null ? String(result.issueNumber) : '?';
      const url = typeof result.issueUrl === 'string' ? result.issueUrl : '';
      this.submitStatusEl.textContent = i18n.t('snap.submitRelaySuccess', { issue, url });
      this.showToast(i18n.t('toast.relaySubmitted', { issue }));
    } catch (err) {
      if (err instanceof AgentProtocolError && err.code === 'E_RELAY_NOT_CONFIGURED') {
        this.submitStatusEl.textContent = i18n.t('snap.submitRelayNotConfigured', {
          hash: hashShort,
        });
        this.showToast(i18n.t('toast.relayNotConfigured'));
      } else {
        const msg = err instanceof Error ? err.message : String(err);
        this.submitStatusEl.textContent = i18n.t('snap.submitRelayError', { msg });
        this.showToast(msg);
      }
    } finally {
      this.btnSubmitRelay.disabled = false;
    }
  }

  private updatePresetDescription(): void {
    const key = `preset.${this.params.preset}.summary` as TranslationKey;
    this.presetDesc.textContent = i18n.t(key);
  }

  private refreshRuleUI(): void {
    const v = this.engine.ruleValidation;
    this.badgeReversible.textContent = v.isReversible
      ? i18n.t('rule.reversibleYes')
      : i18n.t('rule.reversibleNo');
    this.badgeReversible.className = `status-pill ${v.isReversible ? 'ok' : 'fail'}`;

    this.badgeConserving.textContent = v.isParticleConserving
      ? i18n.t('rule.conservingYes')
      : i18n.t('rule.conservingNo');
    this.badgeConserving.className = `status-pill ${v.isParticleConserving ? 'ok' : 'warn'}`;

    this.badgeSelfInverse.textContent = v.isReversible
      ? v.isSelfInverse
        ? i18n.t('rule.selfInverseYes')
        : i18n.t('rule.selfInverseNo')
      : i18n.t('rule.notBijection');

    this.ruleEditor.render(this.engine.rule, v);
  }

  private refreshStateUI(clearTestNotice: boolean): void {
    this.statStep.textContent = String(this.engine.stepCount);
    this.statPhase.textContent = this.engine.nextPhase === 0 ? '0 (0,0)' : '1 (1,1)';
    const live = this.engine.getLiveCount();
    this.statLive.textContent = String(live);
    this.statDensity.textContent = `${(this.engine.getDensity() * 100).toFixed(2)}%`;

    if (clearTestNotice) {
      this.reversibilityResultEl.className = 'test-result neutral';
      this.reversibilityResultEl.textContent = i18n.t('rev.idle');
    }
    this.refreshInspector();
  }

  private refreshInspector(): void {
    if (!this.selectedCell) {
      this.view.setSelectedBlock(null);
      this.inspector.render(null);
      return;
    }
    const info = this.engine.inspectBlockAtCell(
      this.selectedCell.x,
      this.selectedCell.y,
      this.engine.nextPhase,
    );
    this.view.setSelectedBlock(info);
    this.inspector.render(info);
  }

  private updateTelemetry(metrics: LoopMetrics): void {
    this.statStep.textContent = String(this.engine.stepCount);
    this.statPhase.textContent = this.engine.nextPhase === 0 ? '0 (0,0)' : '1 (1,1)';
    this.statLive.textContent = String(this.engine.getLiveCount());
    this.statDensity.textContent = `${(this.engine.getDensity() * 100).toFixed(2)}%`;
    this.statSps.textContent = `${metrics.measuredStepsPerSec.toFixed(1)} ${i18n.t('unit.sps')}`;
    this.statFps.textContent = `${metrics.measuredFps} FPS`;
    this.throttleHint.classList.toggle('hidden', !metrics.isThrottled);
  }

  private bumpBaseline(toastMessage: string): void {
    this.baselineNumber += 1;
    this.baselineBadge.textContent = i18n.t('inspector.baseline', { n: this.baselineNumber });
    this.showToast(toastMessage);
  }

  private showToast(message: string): void {
    this.toastBanner.textContent = message;
    this.toastBanner.classList.remove('hidden');
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    this.toastTimer = window.setTimeout(() => {
      this.toastBanner.classList.add('hidden');
    }, 3200);
  }

  private getAgentStateSnapshot(): AgentStateSnapshot {
    const m = this.loop.getMetrics();
    return {
      protocol: AGENT_PROTOCOL_ID,
      version: AGENT_PROTOCOL_VERSION,
      locale: i18n.getLocale(),
      width: this.engine.width,
      height: this.engine.height,
      stepCount: this.engine.stepCount,
      nextPhase: this.engine.nextPhase,
      liveCells: this.engine.getLiveCount(),
      density: this.engine.getDensity(),
      isRunning: this.loop.isRunning(),
      direction: this.loop.getDirection(),
      targetStepsPerSec: this.loop.getTargetStepsPerSec(),
      fps: m.measuredFps,
      stepsPerSec: m.measuredStepsPerSec,
      camera: this.view.getCameraMode(),
      showBlockGrid: this.toggleBlockGrid.checked,
      trailsEnabled: this.toggleTrails.checked,
      hasLatticeView: this.view.drawsLattice,
      preset: this.params.preset,
      seed: this.params.seed,
      isReversible: this.engine.ruleValidation.isReversible,
      isParticleConserving: this.engine.ruleValidation.isParticleConserving,
      isSelfInverse: this.engine.ruleValidation.isSelfInverse,
      rule: Array.from(this.engine.rule),
      baselineNumber: this.baselineNumber,
      urlWarnings: [...this.urlWarnings],
    };
  }
}
