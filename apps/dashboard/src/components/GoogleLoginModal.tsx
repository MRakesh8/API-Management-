import { useState } from 'react';
import { ArrowRight, Loader2, ShieldCheck, UserCheck, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export function GoogleLoginModal() {
  const { authPrompt, closeAuthModal, devLogin } = useAuth();
  const navigate = useNavigate();
  const [signingIn, setSigningIn] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!authPrompt) {
    return null;
  }

  const handleDevLogin = async () => {
    try {
      setSigningIn(true);
      setErrorMsg(null);
      const returnTo = authPrompt.returnTo;
      await devLogin({ email: 'dev@nova.local', displayName: 'Local Developer' });
      closeAuthModal();
      if (returnTo) {
        navigate(returnTo);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="google-auth-modal-title"
    >
      <div className="relative w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl">
        <button
          type="button"
          onClick={closeAuthModal}
          aria-label="Close sign in dialog"
          className="absolute right-4 top-4 rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="mb-4 inline-flex h-11 w-11 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-400">
          <ShieldCheck className="h-6 w-6" />
        </div>

        <h2 id="google-auth-modal-title" className="text-xl font-semibold text-white">
          Sign in with Google to continue
        </h2>
        <p className="mt-2 text-sm text-slate-300">
          Sign in to <span className="font-medium text-cyan-300">{authPrompt.actionLabel}</span>.
          After signing in, NOVA will automatically take you right back to continue.
        </p>

        {errorMsg && (
          <div className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
            {errorMsg}
          </div>
        )}

        <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-400">
          <p className="font-medium text-slate-300">Local Development Mode:</p>
          <p className="mt-1">
            Google login has been bypassed for local testing. Click below to instantly sign in as a
            Local Developer with isolated workspace privileges.
          </p>
        </div>

        <div className="mt-6 flex flex-col gap-2.5">
          <button
            type="button"
            onClick={handleDevLogin}
            disabled={signingIn}
            data-testid="google-signin-continue-btn"
            className="inline-flex w-full items-center justify-center gap-2.5 rounded-xl bg-cyan-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-50"
          >
            {signingIn ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <UserCheck className="h-4 w-4" />
            )}
            <span>Sign in as Local Developer</span>
            <ArrowRight className="ml-auto h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={closeAuthModal}
            className="w-full rounded-xl border border-slate-700 px-4 py-2 text-sm font-medium text-slate-300 hover:bg-slate-800"
          >
            Continue exploring as Guest
          </button>
        </div>
      </div>
    </div>
  );
}
