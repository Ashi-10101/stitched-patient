/**
 * Session screen: what the session page shows for a `useSimulationSession`
 * result (play-mode design "Session page refactor"; Requirements 1.1–1.6,
 * 1.8–1.11).
 *
 * Presentational only: it makes no API call and owns no session state. The
 * Safety_Notice is rendered exactly once, above every mode. The loading and
 * connecting screens replace only the view content; the hook keeps running.
 */

'use client';

import type { SimulationSession } from '@/hooks/useSimulationSession';
import type { BedsideMonitor } from '@/hooks/useBedsideMonitor';
import type { SessionUiState } from '@/lib/sessionState';
import { ClinicianView } from './ClinicianView';
import { OpeningScene } from './OpeningScene';
import { PlayView } from './PlayView';
import { SafetyNotice } from './SafetyNotice';
import { ViewSwitcher } from './ViewSwitcher';

export const LOADING_TEXT = 'Loading session...';
export const CONNECTING_TEXT = 'Connecting to simulation...';

export type SessionScreenMode = 'loading' | 'opening' | 'connecting' | 'play' | 'clinician';

/**
 * Which content the screen shows, in this order:
 * - 'loading' while the case loads;
 * - 'opening' when openingShown is true (Play view, case has play.opening, not dismissed);
 * - 'connecting' while the Vitals_Stream is not open and no sample has been
 *   delivered yet (after a sample, a disconnect keeps the current view);
 * - 'play' when the Play view is selected and the case has a Play_Section;
 * - 'clinician' otherwise (including a case that failed to load).
 */
export function sessionScreenMode(
  state: Pick<SessionUiState, 'caseStatus' | 'connected' | 'latestSample' | 'view' | 'caseData' | 'openingShown'>,
): SessionScreenMode {
  if (state.caseStatus === 'loading') return 'loading';
  if (state.openingShown && state.view === 'play' && state.caseData?.play?.opening !== undefined) return 'opening';
  if (!state.connected && state.latestSample === null) return 'connecting';
  if (state.view === 'play' && state.caseData?.play !== undefined) return 'play';
  return 'clinician';
}

export interface SessionScreenProps {
  sim: SimulationSession;
  /** The bedside monitor, passed to both views (bedside-monitor 2.10, 6.4). */
  monitor?: BedsideMonitor;
}

export function SessionScreen({ sim, monitor }: SessionScreenProps) {
  const { state, actions, notices } = sim;
  const mode = sessionScreenMode(state);

  const switcher = (
    <ViewSwitcher
      view={state.view}
      caseStatus={state.caseStatus}
      hasPlay={state.caseData?.play !== undefined}
      onSelect={actions.selectView}
    />
  );

  return (
    <>
      <SafetyNotice />
      {mode === 'play' ? (
        <main className="min-h-[calc(100vh-var(--notice-h))]">
          <PlayView sim={sim} toolbarStart={switcher} monitor={monitor} />
        </main>
      ) : (
        <main className="min-h-[calc(100vh-var(--notice-h))] p-6 space-y-6">
          {switcher}
          {mode === 'loading' && (
            <div role="status" className="flex flex-col items-center justify-center py-24 text-center">
              <div className="text-xl">{LOADING_TEXT}</div>
            </div>
          )}
          {mode === 'connecting' && (
            <div role="status" className="flex flex-col items-center justify-center py-24 text-center">
              <div className="text-xl">{CONNECTING_TEXT}</div>
              {notices.streamError && <div className="mt-2 text-base text-red-400">{notices.streamError}</div>}
            </div>
          )}
          {/* The Opening_Scene comes before the first Play_View; the Safety_Notice
              stays above it and the View_Switcher with it (bedside-monitor 10.1, 10.9, 13.4). */}
          {mode === 'opening' && state.caseData?.play?.opening !== undefined && (
            <OpeningScene situationText={state.caseData.play.opening.situationText} onStart={actions.dismissOpening} />
          )}
          {mode === 'clinician' && <ClinicianView sim={sim} monitor={monitor} />}
        </main>
      )}
    </>
  );
}
