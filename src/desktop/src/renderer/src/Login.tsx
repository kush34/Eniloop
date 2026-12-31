import { ExternalLink, Loader2 } from 'lucide-react';
import type { AuthState } from '../../shared/types';
import { BrandLogo } from './BrandLogo';

export function Login({ auth, error, onLogin, onOpen }: {
  auth: Extract<AuthState, { state: 'signed-out' | 'signing-in' }>;
  error?: string | null;
  onLogin: () => void;
  onOpen: (url: string) => void;
}) {
  const signingIn = auth.state === 'signing-in';
  const code = signingIn ? auth.userCode : undefined;
  const message = (auth.state === 'signed-out' && auth.error) || error;
  return (
    <div className="login-screen">
      <div className="login-glow" aria-hidden="true" />
      <div className="login-card">
        <BrandLogo height={26} />
        <div className="login-heading">
          <h1>EniLoop</h1>
          <p>
            {signingIn
              ? 'Authorize this computer in your browser. EniLoop continues on its own once GitHub confirms.'
              : "Sign in with GitHub to use your EniLoop app's models and run the coding agent on this computer."}
          </p>
        </div>
        {!signingIn ? (
          <>
            {message && <div className="login-error" role="alert">{message}</div>}
            <button className="btn-primary" onClick={onLogin}>Sign in with GitHub</button>
            <p className="login-footnote">Uses the same account as your EniLoop web app. A repository must be connected there.</p>
          </>
        ) : !code ? (
          <div className="login-waiting"><Loader2 size={16} className="spin" /> Contacting GitHub…</div>
        ) : (
          <>
            {message && <div className="login-error" role="alert">{message}</div>}
            <div className="device-label">Enter this code on GitHub</div>
            <div className="device-code" aria-label={`GitHub code ${code}`}>{code}</div>
            <button className="btn-primary" onClick={() => auth.verificationUri && onOpen(auth.verificationUri)}>
              <ExternalLink size={15} /> Open GitHub
            </button>
            <div className="login-waiting"><Loader2 size={15} className="spin" /> Waiting for you to authorize…</div>
            <p className="login-footnote">The code expires in 15 minutes. Keep this window open.</p>
          </>
        )}
      </div>
    </div>
  );
}
