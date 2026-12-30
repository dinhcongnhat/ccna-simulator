import { useMemo } from 'react';
import { afterSignIn, parseHash } from '../../routes';
import { useAuth } from '../../state/auth';
import { LegalView } from '../legal/LegalView';
import { LoginView, OAuthCallbackView, ResetPasswordView } from './LoginView';

const go = (hash: string) => {
  window.location.hash = hash;
};

/** Sign-in and registration, the return from Google, password reset, terms and privacy. */
export function AccountPages({ hash }: { hash: string }) {
  const route = useMemo(() => parseHash(hash), [hash]);
  if (route.view === 'login') {
    return (
      <div className="layout login">
        <LoginView
          key={route.mode}
          initialMode={route.mode}
          oauthError={route.error}
          returnTo={route.next}
          onSuccess={() => go(afterSignIn(useAuth.getState().user?.role, route.next))}
        />
      </div>
    );
  }
  if (route.view === 'oauth') {
    return (
      <div className="layout login">
        <OAuthCallbackView code={route.code} next={route.next} onFailed={(err) => window.location.replace(`#/login?error=${err}&next=${encodeURIComponent(route.next)}`)} />
      </div>
    );
  }
  if (route.view === 'reset') {
    return (
      <div className="layout login">
        <ResetPasswordView token={route.token} onDone={() => go('#/login')} />
      </div>
    );
  }
  if (route.view === 'legal') {
    return (
      <div className="layout login">
        <LegalView doc={route.doc} />
      </div>
    );
  }
  return null;
}
