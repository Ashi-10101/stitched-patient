/**
 * Session page: opens one simulation session and shows it in the Play or
 * Clinician view. All I/O lives in `useSimulationSession`, the bedside
 * monitor's traces and sound in `useBedsideMonitor`; the layout lives in
 * `SessionScreen`.
 */

'use client';

import { useParams } from 'next/navigation';
import { useSimulationSession } from '@/hooks/useSimulationSession';
import { useBedsideMonitor } from '@/hooks/useBedsideMonitor';
import { SessionScreen } from '@/components/SessionScreen';

export default function SessionPage() {
  const { sessionId } = useParams() as { sessionId: string };
  const sim = useSimulationSession(sessionId);
  // One monitor per page, fed from the session state whichever view is shown (bedside-monitor 2.10, 6.4).
  const monitor = useBedsideMonitor(sessionId, sim.state);
  return <SessionScreen sim={sim} monitor={monitor} />;
}
