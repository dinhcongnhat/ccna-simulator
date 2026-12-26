import { create } from 'zustand';
import { apiClient } from '../services/apiClient';
import { useAuth } from './auth';

export type Mark = {
  kind: 'book' | 'lab' | 'lesson' | 'question';
  resource: string;
  position: number;
  furthest: number;
  bookmarked?: boolean;
  quizScore?: number;
  completed: boolean;
  updatedAtUtc: string;
};
type Marks = Record<string, Mark>;
export const useLearning = create<{ marks: Marks; loading: boolean; offline: boolean }>(() => ({
  marks: {},
  loading: false,
  offline: false,
}));

let generation = 0;
let queue = Promise.resolve();
const owner = () => useAuth.getState().user?.id;
const key = () => 'academy:study-pending:' + (owner() ?? 'guest');
function read(): Marks {
  try {
    return JSON.parse(localStorage.getItem(key()) || '{}');
  } catch {
    return {};
  }
}
let pending: Marks = {};
function persist() {
  try {
    localStorage.setItem(key(), JSON.stringify(pending));
  } catch {
    /* memory only */
  }
}
function flush(id: string, item: Mark) {
  const stamp = generation;
  if (!owner() || !useAuth.getState().ready) return;
  queue = queue.then(async () => {
    if (stamp !== generation || pending[id] !== item) return;
    const response = await apiClient.request<Mark>('/me/progress', {
      method: 'PUT',
      body: JSON.stringify(item),
      keepalive: true,
    });
    if (stamp !== generation || pending[id] !== item) return;
    if (response.ok) {
      delete pending[id];
      persist();
      useLearning.setState((s) => ({ marks: { ...s.marks, [id]: response.data }, offline: false }));
    } else useLearning.setState({ offline: true });
  });
}

export function track(
  kind: Mark['kind'],
  resource: string,
  completed = false,
  position = 1,
  lesson?: Pick<Mark, 'bookmarked' | 'quizScore'>,
) {
  const id = kind + ':' + resource;
  const previous = useLearning.getState().marks[id];
  const item = {
    ...lesson,
    kind,
    resource,
    position,
    completed: completed || ((kind === 'lab' || kind === 'book') && !!previous?.completed),
    furthest: Math.max(position, previous?.furthest ?? 0),
    updatedAtUtc: new Date().toISOString(),
  };
  pending[id] = item;
  persist();
  useLearning.setState((s) => ({ marks: { ...s.marks, [id]: item } }));
  flush(id, item);
}

async function hydrate() {
  const stamp = ++generation;
  pending = read();
  const signedIn = !!owner();
  useLearning.setState({ marks: { ...pending }, loading: signedIn, offline: false });
  if (!signedIn || !useAuth.getState().ready) return;
  const result = await apiClient.request<Mark[]>('/me/progress');
  if (stamp !== generation) return;
  const remote = result.ok && Array.isArray(result.data) ? result.data : [];
  const marks = Object.fromEntries(remote.map((m) => [m.kind + ':' + m.resource, m]));
  useLearning.setState((s) => ({ marks: { ...marks, ...s.marks }, loading: false, offline: !result.ok }));
  Object.entries(pending).forEach(([id, item]) => flush(id, item));
}
export async function clearLabs() {
  const stamp = generation;
  await queue;
  if (stamp !== generation) return false;
  if (owner() && !(await apiClient.request('/me/progress/labs', { method: 'DELETE' })).ok) return false;
  if (stamp !== generation) return false;
  const removeLabs = (entries: Marks) => Object.fromEntries(Object.entries(entries).filter(([, m]) => m.kind !== 'lab'));
  pending = removeLabs(pending);
  persist();
  useLearning.setState((s) => ({ marks: removeLabs(s.marks) }));
  return true;
}
useAuth.subscribe((state, prev) => {
  if (state.user?.id !== prev.user?.id || state.ready !== prev.ready) void hydrate();
});
if (typeof window !== 'undefined') {
  void hydrate();
  window.addEventListener('online', () => void hydrate());
}
