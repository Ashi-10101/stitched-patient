/**
 * Session UI state and its reducer (design "sessionState.ts — the reducer").
 *
 * Pure: no Wall_Clock_Time, storage, network or randomness. The reducer never
 * mutates its input and returns the same state object when an action changes
 * nothing.
 */

import { BREATH_DEPTH_DEFAULT, DEFAULT_BEAT_PERIOD_S, DEFAULT_BREATH_PERIOD_S, mapAvatar } from './avatarMapper';
import { activeExamEntries, activeInterventions, buildLineage } from './branchLineage';
import {
  buildEndingContext,
  earliestInsultTime,
  initialEndingState,
  requiredInterventions,
  rescueGateTime,
  setRescueGate,
  stepEnding,
  type Ending,
  type EndingContext,
  type EndingState,
} from './endingEvaluator';
import { examFinding, isSidedAction } from './examFinding';
import { buildExamEntry } from './examRecord';
import { computeSides, foundSides, shownSwollenSides, type RevealedSides } from './sides';
import { selectSpeech, type SpeechState } from './speechSelector';
import { readVital } from './vitals';
import type {
  AvatarParameters,
  CaseData,
  CheckpointMetadata,
  ExamRecordEntry,
  HintRecordEntry,
  InterventionRecordEntry,
  LineageSegment,
  PlaybackSpeed,
  SessionMetadata,
  Side,
  VitalSigns,
} from '@/types';

export type View = 'play' | 'clinician';

/** Samples kept for the trend chart. */
export const HISTORY_LIMIT = 300;
/** UI constant: after a fork, samples above `forkTime + STALE_TOLERANCE_S` are old-Branch messages. */
export const STALE_TOLERANCE_S = 5;

export interface SessionUiState {
  caseStatus: 'loading' | 'loaded' | 'failed';
  caseData: CaseData | null;
  caseError: string | null;
  session: SessionMetadata | null;
  currentBranchId: string | null;
  lineage: LineageSegment[];
  checkpointsByBranch: Record<string, CheckpointMetadata[]>;
  connected: boolean;
  /** Latest accepted sample on the current Branch. */
  latestSample: VitalSigns | null;
  /** Last HISTORY_LIMIT samples, for the trend chart. */
  history: VitalSigns[];
  /** Armed after a fork. */
  staleGuard: { maxTime: number } | null;
  firstPositiveTidalVolumeMl: number | null;
  avatar: AvatarParameters;
  endingCtx: EndingContext;
  ending: EndingState;
  /** Avatar at the sample that changed the Ending (7.3). */
  endingSnapshot: AvatarParameters | null;
  /**
   * Speech_State of the current Branch (patient-speech 5.5 to 5.9, D1). `null`
   * before the first folded sample, after `caseLoaded` and after a fork.
   */
  speech: SpeechState | null;
  /** Simulation_Time of the last sample folded into `speech` (D2); read by `onSample` only. */
  speechLastTime: number | null;
  hintsRevealed: number;
  hintRecord: HintRecordEntry[];
  interventionRecord: InterventionRecordEntry[];
  /** Every Exam_Record entry of the Session, in recording order (bedside-exam 7.2). */
  examRecord: ExamRecordEntry[];
  /** True after examRecordRestored. The hook persists the record only after this. */
  examRecordLoaded: boolean;
  playing: boolean;
  speed: PlaybackSpeed;
  view: View;
  /**
   * True after caseLoaded exactly when the computed view is 'play', the case has
   * `play.opening`, and the stored dismissal flag is false. `openingDismissed`
   * and `viewSelected('clinician')` clear it and nothing sets it back (10.1, 10.7, 10.10).
   */
  openingShown: boolean;
}

export type SessionAction =
  | { type: 'caseLoaded'; caseData: CaseData; storedView: View | null; openingDismissed: boolean }
  | { type: 'caseFailed'; message: string }
  | { type: 'sessionLoaded'; session: SessionMetadata }
  | { type: 'checkpointsLoaded'; byBranch: Record<string, CheckpointMetadata[]> }
  | { type: 'branchPanelRefreshed'; session: SessionMetadata; byBranch: Record<string, CheckpointMetadata[]> }
  | { type: 'connectionChanged'; connected: boolean }
  | { type: 'sampleReceived'; sample: VitalSigns }
  | { type: 'interventionRecordRestored'; record: InterventionRecordEntry[] }
  | { type: 'interventionSucceeded'; entry: InterventionRecordEntry }
  | { type: 'forkSucceeded'; session: SessionMetadata; newBranchId: string; forkTime: number }
  | { type: 'hintRevealed'; wallClockTime: string }
  | { type: 'viewSelected'; view: View }
  | { type: 'playbackChanged'; playing?: boolean; speed?: PlaybackSpeed }
  | { type: 'examRecordRestored'; record: ExamRecordEntry[] }
  | { type: 'examPerformed'; actionId: string; side: Side | null; wallClockTime: string }
  | { type: 'openingDismissed' };

/** Avatar shown before the first sample: the mapper's defaults with no bands. */
function defaultAvatar(): AvatarParameters {
  return {
    skinTone: 'healthy',
    breathing: { stopped: false, periodS: DEFAULT_BREATH_PERIOD_S, depth: BREATH_DEPTH_DEFAULT },
    heartbeat: { stopped: false, periodS: DEFAULT_BEAT_PERIOD_S },
    sweating: false,
    swollenSides: [],
    decompressedSides: [],
    overallStatus: 'normal',
    bands: {},
  };
}

export function initialSessionState(): SessionUiState {
  // Same gate as `buildEndingContext` gives without a Play_Section: -Infinity.
  const endingCtx: EndingContext = {
    play: undefined,
    rescueFromTime: 0,
    rescueGateTime: rescueGateTime(requiredInterventions(undefined), [], undefined),
  };
  return {
    caseStatus: 'loading',
    caseData: null,
    caseError: null,
    session: null,
    currentBranchId: null,
    lineage: [],
    checkpointsByBranch: {},
    connected: false,
    latestSample: null,
    history: [],
    staleGuard: null,
    firstPositiveTidalVolumeMl: null,
    avatar: defaultAvatar(),
    endingCtx,
    ending: initialEndingState(endingCtx),
    endingSnapshot: null,
    speech: null,
    speechLastTime: null,
    hintsRevealed: 0,
    hintRecord: [],
    interventionRecord: [],
    examRecord: [],
    examRecordLoaded: false,
    playing: false,
    speed: '1x',
    view: 'play',
    openingShown: false,
  };
}

/** Branch_Lineage for the current Branch, or `[]` before the Session is known. */
function lineageFor(
  session: SessionMetadata | null,
  currentBranchId: string | null,
  checkpointsByBranch: Record<string, CheckpointMetadata[]>,
): LineageSegment[] {
  if (session === null || currentBranchId === null) return [];
  return buildLineage(session.branches ?? [], currentBranchId, checkpointsByBranch);
}

/**
 * Simulation_Time "now" on the current Branch when no new sample is at hand
 * (Requirement 9.5): the latest sample's time; else the current Branch's fork
 * time; else 0 (the Session's first Branch).
 */
function currentSimulationTime(state: SessionUiState): number {
  return state.latestSample?.simulation_time ?? state.lineage[0]?.forkTime ?? 0;
}

/**
 * Which Swollen_Sides the Avatar may draw (bedside-exam 4.6, 9.1, 9.5): all of
 * them for a case without an Exam_Section or after an Ending; otherwise only
 * the Found_Sides of the lineage's Active_Exam_Entries.
 */
function revealedSidesFor(
  caseData: CaseData | null,
  ending: Ending,
  examRecord: readonly ExamRecordEntry[],
  lineage: LineageSegment[],
): RevealedSides {
  if (caseData?.play?.exam === undefined) return 'all';
  if (ending !== 'none') return 'all';
  return foundSides(activeExamEntries(examRecord, lineage));
}

/** Same length and the same sides in the same order. */
function sameSides(a: readonly Side[], b: readonly Side[]): boolean {
  return a.length === b.length && a.every((side, i) => side === b[i]);
}

/**
 * Recomputes only `swollenSides` and `decompressedSides` of the Avatar from the
 * lineage's Active_Interventions, at `currentSimulationTime` (4.14, 4.15, 4.20),
 * with Swollen_Sides gated by `revealedSidesFor` (bedside-exam 9.1, 9.2).
 * Returns the same state when both lists are unchanged element by element.
 * Like `onSample`, it leaves the Avatar as is without a loaded Play_Section.
 */
function withSides(state: SessionUiState): SessionUiState {
  const caseData = state.caseData;
  if (caseData === null || caseData.play === undefined) return state;
  const sides = computeSides(
    currentSimulationTime(state),
    caseData.timeline?.scheduledInsults ?? [],
    activeInterventions(state.interventionRecord, state.lineage),
  );
  const swollenSides = shownSwollenSides(
    sides.swollenSides,
    revealedSidesFor(caseData, state.ending.ending, state.examRecord, state.lineage),
  );
  const sameSwollen = sameSides(swollenSides, state.avatar.swollenSides);
  const sameDecompressed = sameSides(sides.decompressedSides, state.avatar.decompressedSides);
  if (sameSwollen && sameDecompressed) return state;
  // An unchanged list keeps its array, so only a changed list differs.
  return {
    ...state,
    avatar: {
      ...state.avatar,
      swollenSides: sameSwollen ? state.avatar.swollenSides : swollenSides,
      decompressedSides: sameDecompressed ? state.avatar.decompressedSides : sides.decompressedSides,
    },
  };
}

/**
 * Recomputes the Rescue_Gate_Time from the case's Required_Interventions and
 * the lineage's Active_Interventions, and applies it with `setRescueGate`
 * (6.23, 6.24). Only Gate_Entries, at or after the case's Earliest_Insult_Time,
 * count (6.25, 6.26); the other entries stay in the record (6.27). Returns the
 * same state when the gate is unchanged.
 */
function withRescueGate(state: SessionUiState): SessionUiState {
  const gate = rescueGateTime(
    requiredInterventions(state.caseData?.play),
    activeInterventions(state.interventionRecord, state.lineage),
    state.caseData ? earliestInsultTime(state.caseData) : undefined,
  );
  const next = setRescueGate(state.endingCtx, state.ending, gate);
  if (next.ctx === state.endingCtx && next.state === state.ending) return state;
  return { ...state, endingCtx: next.ctx, ending: next.state };
}

function onFork(
  state: SessionUiState,
  session: SessionMetadata,
  newBranchId: string,
  forkTime: number,
): SessionUiState {
  // The new Branch's Checkpoint list may not be loaded yet. The service copies
  // the fork Checkpoint into the new Branch at the same Simulation_Time, so a
  // stand-in entry at `forkTime` lets `buildLineage` bound the parent segment
  // at once. A real list loaded later replaces it and gives the same lineage.
  let checkpointsByBranch = state.checkpointsByBranch;
  if (checkpointsByBranch[newBranchId] === undefined) {
    const branch = (session.branches ?? []).find((b) => b.branch_id === newBranchId);
    const forkCopy: CheckpointMetadata = {
      checkpoint_id: branch?.forked_from_checkpoint ?? `${newBranchId}-fork`,
      simulation_time: forkTime,
      created_at: branch?.created_at ?? '',
      is_automatic: false,
    };
    checkpointsByBranch = { ...checkpointsByBranch, [newBranchId]: [forkCopy] };
  }
  const lineage = lineageFor(session, newBranchId, checkpointsByBranch);

  // Avatar at the fork point: default vital-derived fields, sides of the new lineage.
  const caseData = state.caseData;
  const play = caseData?.play;
  const avatar =
    caseData !== null && play !== undefined
      ? mapAvatar({
          sample: { simulation_time: forkTime },
          alarms: caseData.alarms,
          play,
          scheduledInsults: caseData.timeline?.scheduledInsults ?? [],
          activeInterventions: activeInterventions(state.interventionRecord, lineage),
          previous: null,
          firstPositiveTidalVolumeMl: state.firstPositiveTidalVolumeMl,
          // The new Branch starts with Ending `none`; a side found only after
          // the fork time is no longer drawn (bedside-exam 9.4).
          revealedSides: revealedSidesFor(caseData, 'none', state.examRecord, lineage),
        })
      : defaultAvatar();

  // A fresh Ending state: stepEnding ignores non-increasing times, so the old
  // Branch's state must not be reused (6.11). Speech likewise starts over: no
  // speech until the first new-Branch sample, which has no previous state
  // (patient-speech 5.5).
  return {
    ...state,
    session,
    currentBranchId: newBranchId,
    checkpointsByBranch,
    lineage,
    latestSample: null,
    history: [],
    staleGuard: { maxTime: forkTime + STALE_TOLERANCE_S },
    avatar,
    ending: initialEndingState(state.endingCtx),
    endingSnapshot: null,
    speech: null,
    speechLastTime: null,
  };
}

function onHint(state: SessionUiState, wallClockTime: string): SessionUiState {
  const hints = state.caseData?.play?.hints ?? [];
  if (state.hintsRevealed >= hints.length) return state;
  const entry: HintRecordEntry = {
    hintIndex: state.hintsRevealed + 1,
    branchId: state.currentBranchId ?? '',
    simulationTime: currentSimulationTime(state),
    wallClockTime,
  };
  return { ...state, hintsRevealed: state.hintsRevealed + 1, hintRecord: [...state.hintRecord, entry] };
}

/**
 * One Exam_Button activation (bedside-exam 6.3, 6.5, 6.8, 6.9, 7.1). Returns
 * the same state, adding nothing, without an Exam_Section, without a current
 * Branch, after an Ending, for an unknown action id, or for a side that does
 * not fit the action. Otherwise appends one entry and recomputes the sides;
 * no other field changes.
 */
function onExam(
  state: SessionUiState,
  actionId: string,
  side: Side | null,
  wallClockTime: string,
): SessionUiState {
  const caseData = state.caseData;
  const exam = caseData?.play?.exam;
  if (caseData === null || exam === undefined) return state;
  const branchId = state.currentBranchId;
  if (branchId === null) return state;
  if (state.ending.ending !== 'none') return state;
  const action = exam.actions.find((a) => a.id === actionId);
  if (action === undefined) return state;
  if (isSidedAction(action) ? side === null : side !== null) return state;

  const simulationTime = currentSimulationTime(state);
  const finding = examFinding({
    action,
    side,
    caseData,
    simulationTime,
    sample: state.latestSample,
    activeInterventions: activeInterventions(state.interventionRecord, state.lineage),
  });
  const entry = buildExamEntry({ actionId, side, simulationTime, branchId, finding, wallClockTime });
  return withSides({ ...state, examRecord: [...state.examRecord, entry] });
}

function onSample(state: SessionUiState, sample: VitalSigns): SessionUiState {
  // 1. Stale-sample guard: time-only, because messages carry no branch_id.
  const guard = state.staleGuard;
  if (guard !== null && sample.simulation_time > guard.maxTime) return state;

  // 2. Latest sample and capped history. While paused the service re-sends the
  // cached sample at 1 Hz with the same simulation_time, so a sample at the
  // time of the last entry replaces it: a long pause must not fill the history
  // with copies and push the trend out.
  const last = state.history[state.history.length - 1];
  const history =
    last !== undefined && last.simulation_time === sample.simulation_time
      ? [...state.history.slice(0, -1), sample]
      : state.history.length >= HISTORY_LIMIT
        ? [...state.history.slice(state.history.length - HISTORY_LIMIT + 1), sample]
        : [...state.history, sample];

  // 3. First positive tidal volume of the Session.
  let firstPositiveTidalVolumeMl = state.firstPositiveTidalVolumeMl;
  if (firstPositiveTidalVolumeMl === null) {
    const tv = readVital(sample, 'tidalVolume');
    if (tv !== undefined && tv > 0) firstPositiveTidalVolumeMl = tv;
  }

  // 4. Ending, advanced by this sample. Stepped before the Avatar because the
  //    side gate reads it; `stepEnding` does not read the Avatar.
  const ending = stepEnding(state.endingCtx, state.ending, sample);

  // 5. Avatar, from the previous sample's parameters. Needs the case's alarms
  //    and Play_Section; without them the Avatar is not shown and stays as is.
  //    The sample that changes the Ending is drawn ungated (bedside-exam 9.5).
  const caseData = state.caseData;
  const play = caseData?.play;
  const avatar =
    caseData !== null && play !== undefined
      ? mapAvatar({
          sample,
          alarms: caseData.alarms,
          play,
          scheduledInsults: caseData.timeline?.scheduledInsults ?? [],
          activeInterventions: activeInterventions(state.interventionRecord, state.lineage),
          previous: state.avatar,
          firstPositiveTidalVolumeMl,
          revealedSides: revealedSidesFor(caseData, ending.ending, state.examRecord, state.lineage),
        })
      : state.avatar;

  // 6. Snapshot of the Avatar when the Ending leaves `none`.
  const endingSnapshot =
    state.ending.ending === 'none' && ending.ending !== 'none' ? avatar : state.endingSnapshot;

  // 7. Speech_State (patient-speech 5.7, D1, D2): stepped after the Ending, so
  //    it sees the Ending after this sample. Same time rule as 6.8 with its own
  //    last time, because `ending.lastTime` freezes once the Ending is set.
  //    The gate is the one `stepEnding` used for this sample.
  let speech = state.speech;
  let speechLastTime = state.speechLastTime;
  const t = sample.simulation_time;
  if (
    caseData !== null &&
    state.currentBranchId !== null &&
    Number.isFinite(t) &&
    (speechLastTime === null || t > speechLastTime)
  ) {
    speech = selectSpeech({
      sample,
      caseData,
      ending: ending.ending,
      simulationTime: t,
      branchId: state.currentBranchId,
      rescueGateTime: state.endingCtx.rescueGateTime,
      previous: state.speech,
    });
    speechLastTime = t;
  }

  return {
    ...state,
    staleGuard: null,
    latestSample: sample,
    history,
    firstPositiveTidalVolumeMl,
    avatar,
    ending,
    endingSnapshot,
    speech,
    speechLastTime,
  };
}

export function sessionReducer(state: SessionUiState, action: SessionAction): SessionUiState {
  switch (action.type) {
    case 'caseLoaded': {
      const { caseData, storedView, openingDismissed } = action;
      const hasPlay = caseData.play !== undefined;
      const view: View = hasPlay ? (storedView ?? 'play') : 'clinician';
      const endingCtx = buildEndingContext(caseData);
      // openingShown is true after caseLoaded exactly when the computed view is 'play',
      // the case has play.opening, and the stored dismissal flag is false (10.1, 10.7, 10.10).
      const openingShown = view === 'play' && caseData.play?.opening !== undefined && !openingDismissed;
      return withRescueGate({
        ...state,
        caseStatus: 'loaded',
        caseData,
        caseError: null,
        endingCtx,
        ending: initialEndingState(endingCtx),
        endingSnapshot: null,
        speech: null,
        speechLastTime: null,
        view,
        openingShown,
      });
    }

    case 'caseFailed':
      return { ...state, caseStatus: 'failed', caseError: action.message, view: 'clinician' };

    case 'sessionLoaded': {
      const { session } = action;
      const currentBranchId = session.current_branch_id;
      // A new lineage can make restored entries active (bedside-exam 9.2).
      return withRescueGate(
        withSides({
          ...state,
          session,
          currentBranchId,
          lineage: lineageFor(session, currentBranchId, state.checkpointsByBranch),
        }),
      );
    }

    case 'checkpointsLoaded': {
      // A newly loaded list replaces that Branch's earlier list; other Branches keep theirs.
      const checkpointsByBranch = { ...state.checkpointsByBranch, ...action.byBranch };
      return withRescueGate(
        withSides({
          ...state,
          checkpointsByBranch,
          lineage: lineageFor(state.session, state.currentBranchId, checkpointsByBranch),
        }),
      );
    }

    case 'branchPanelRefreshed': {
      // Guard: apply only if session.current_branch_id matches state.currentBranchId (Requirement 12.6)
      if (action.session.current_branch_id !== state.currentBranchId) return state;
      
      // Merge byBranch as checkpointsLoaded does
      const checkpointsByBranch = { ...state.checkpointsByBranch, ...action.byBranch };
      
      // Recompute lineage, pass through withSides and withRescueGate
      // Changes only: session, checkpointsByBranch, lineage, and what withSides/withRescueGate derive
      return withRescueGate(
        withSides({
          ...state,
          session: action.session,
          checkpointsByBranch,
          lineage: lineageFor(action.session, state.currentBranchId, checkpointsByBranch),
        }),
      );
    }

    case 'connectionChanged':
      return action.connected === state.connected ? state : { ...state, connected: action.connected };

    case 'sampleReceived':
      return onSample(state, action.sample);

    case 'viewSelected': {
      // Play is unavailable without a loaded Play_Section (1.2, 1.11).
      if (action.view === 'play' && state.caseData?.play === undefined) return state;
      if (action.view === state.view) return state;
      // Switching to clinician clears openingShown (10.7).
      const openingShown = action.view === 'clinician' ? false : state.openingShown;
      return openingShown === state.openingShown
        ? { ...state, view: action.view }
        : { ...state, view: action.view, openingShown };
    }

    case 'playbackChanged': {
      const playing = action.playing ?? state.playing;
      const speed = action.speed ?? state.speed;
      return playing === state.playing && speed === state.speed ? state : { ...state, playing, speed };
    }

    case 'interventionRecordRestored':
      return withRescueGate(withSides({ ...state, interventionRecord: action.record }));

    case 'interventionSucceeded':
      return withRescueGate(
        withSides({ ...state, interventionRecord: [...state.interventionRecord, action.entry] }),
      );

    case 'examRecordRestored':
      // Replaces rather than merges, so a second dispatch is harmless (7.5).
      return withSides({ ...state, examRecord: action.record, examRecordLoaded: true });

    case 'examPerformed':
      return onExam(state, action.actionId, action.side, action.wallClockTime);

    case 'forkSucceeded':
      // onFork resets the Ending state; the gate is then recomputed for the new lineage (6.21).
      return withRescueGate(onFork(state, action.session, action.newBranchId, action.forkTime));

    case 'hintRevealed':
      return onHint(state, action.wallClockTime);

    case 'openingDismissed':
      return state.openingShown ? { ...state, openingShown: false } : state;

    default: {
      const unreachable: never = action;
      return unreachable;
    }
  }
}
