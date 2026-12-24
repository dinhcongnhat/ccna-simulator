import { downloadJson } from '../features/mylab/MyLabsView';
import { snapshotTopologyToLabDefinition } from './customContent';
import { labFileName } from './myLabs';
import { useNetwork } from './network';
import { useStudio } from './studio';

/** The diagram as it is now, as a file that My Lab and the Sandbox can open. */
export function exportCanvas(): void {
  const { topology, positions, annotations } = useNetwork.getState();
  const title = 'OneNetLab';
  const lab = snapshotTopologyToLabDefinition({ id: 'recovered', title, summary: '', briefing: '', domain: '1.0', difficulty: 1, kind: 'challenge', topology, positions, annotations, objectives: [] });
  downloadJson(labFileName(title), JSON.stringify(lab, null, 2));
}

/** The Data Center as it is now, as a file that its Import can open. */
export function exportRoom(): void {
  const { runtime, projection, exportSnapshotJson } = useStudio.getState();
  downloadJson(`${runtime.sessionId}-rev${projection.revision}.json`, exportSnapshotJson());
}
