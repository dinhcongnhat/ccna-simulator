import type { AuthMode } from './features/auth/LoginView';

export type Route =
  | { view: 'login'; mode: AuthMode; error?: string; next: string }
  | { view: 'oauth'; code: string; next: string }
  | { view: 'reset'; token: string }
  | { view: 'legal'; doc: 'terms' | 'privacy' }
  | { view: 'mylabs' }
  | { view: 'mylab'; id: string }
  | { view: 'account' }
  | { view: 'textbooks'; bookId?: string }
  | { view: 'sandbox' }
  | { view: 'catalog' }
  | { view: 'courses'; stage?: string }
  | { view: 'history' }
  | { view: 'mixed'; id: string }
  | { view: 'lab'; id: string }
  | { view: 'exam' }
  | { view: 'pbq' }
  | { view: 'datacenter' }
  | { view: 'dashboard' }
  | { view: 'questions' }
  | { view: 'authoring' }
  | { view: 'admin'; tab?: string };

/** Only in-app hash routes may be used as a post-login destination (no open redirects). */
function safeNext(value: string | null): string {
  return value && /^#\/[\w\-/?=&%.]*$/.test(value) && !/^#\/(login|register|forgot-password|auth|reset-password)\b/.test(value)
    ? value
    : '#/dashboard';
}

export function parseHash(hash: string): Route {
  const q = new URLSearchParams(hash.includes('?') ? hash.slice(hash.indexOf('?') + 1) : '');
  const auth = /^#\/(login|register|forgot-password)\b/.exec(hash);
  if (auth)
    return {
      view: 'login',
      mode: auth[1] === 'register' ? 'register' : auth[1] === 'forgot-password' ? 'forgot' : 'login',
      error: q.get('error') ?? undefined,
      next: safeNext(q.get('next')),
    };
  if (/^#\/auth\/callback\b/.test(hash))
    return {
      view: 'oauth',
      code: q.get('code') ?? '',
      next: safeNext(q.get('next')),
    };
  if (/^#\/reset-password\b/.test(hash)) return { view: 'reset', token: q.get('token') ?? '' };
  if (/^#\/terms\b/.test(hash)) return { view: 'legal', doc: 'terms' };
  if (/^#\/privacy\b/.test(hash)) return { view: 'legal', doc: 'privacy' };
  if (/^#\/account\b/.test(hash)) return { view: 'account' };
  const my = /^#\/my-labs(?:\/([\w-]+))?/.exec(hash);
  if (my) return my[1] ? { view: 'mylab', id: my[1] } : { view: 'mylabs' };
  if (/^#\/datacenter\b/.test(hash)) return { view: 'datacenter' };
  if (/^#\/dashboard\b/.test(hash) || /^#\/overview\b/.test(hash)) return { view: 'dashboard' };
  const books = /^#\/textbooks(?:\/([\w.-]+))?/.exec(hash);
  if (books) return { view: 'textbooks', bookId: books[1] };
  const course = /^#\/courses(?:\/([\w-]+))?/.exec(hash);
  if (course) return { view:'courses',stage:course[1] };
  if (/^#\/history\b/.test(hash)) return { view:'history' };
  const mixed = /^#\/exam\/([a-f0-9-]+)$/i.exec(hash);
  if (mixed) return {view:'mixed',id:mixed[1]!};
  if (/^#\/questions\b/.test(hash)) return { view: 'questions' };
  if (/^#\/authoring\b/.test(hash)) return { view: 'authoring' };
  const admin = /^#\/admin(?:\/([\w-]+))?/.exec(hash);
  if (admin) return { view: 'admin', tab: admin[1] };
  if (/^#\/exam\b/.test(hash)) return { view: 'exam' };
  if (/^#\/pbq\b/.test(hash)) return { view: 'pbq' };
  const m = /^#\/labs(?:\/([\w-]+))?/.exec(hash);
  if (!m) return { view: 'sandbox' };
  return m[1] ? { view: 'lab', id: m[1] } : { view: 'catalog' };
}

/** Sign-in, password and legal pages fill the screen and need neither the simulator nor the terminal. */
export const isAccountPage = (hash: string) => ['login', 'oauth', 'reset', 'legal'].includes(parseHash(hash).view);
