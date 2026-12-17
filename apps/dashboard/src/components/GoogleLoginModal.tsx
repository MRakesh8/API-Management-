import React, { useEffect, useState } from 'react';
import { ArrowRight, Loader2, ShieldCheck, UserCheck, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { buildGoogleLoginStartUrl, useAuth } from '../context/AuthContext';
import { waitForControlPlaneReady, warmControlPlane } from '../lib/backendWake';

export function GoogleLoginModal() {
  const { authPrompt, closeAuthModal, devLogin } = useAuth();
  const navigate = useNavigate();
  const [signingIn, setSigningIn] = useState(false);
  const [wakingServer, setWakingServer] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (authPrompt) {
      warmControlPlane();
    }
  }, [authPrompt]);

  if (!authPrompt) {
    return null;
  }

  const loginUrl = buildGoogleLoginStartUrl(authPrompt.returnTo);

  const handleGoogleClick = async (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    if (wakingServer) return;
    setWakingServer(true);
    setErrorMsg(null);
    const ready = await waitForControlPlaneReady();
    if (!ready) {
      setErrorMsg('Backend server is still waking up. Please wait a moment and try again.');
      setWakingServer(false);
      return;
    }
    window.location.assign(loginUrl);
  };

  const handleDevLogin = async () => {
    try {
      setSigningIn(true);
      setErrorMsg(null);
      const returnTo = authPrompt.returnTo;
      await devLogin();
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#202124]/40 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="google-auth-modal-title"
    >
      <div className="relative w-full max-w-md rounded-2xl border border-[#DADCE0] bg-white p-6 shadow-2xl">
        <button
          type="button"
          onClick={closeAuthModal}
          aria-label="Close sign in dialog"
          className="absolute right-4 top-4 rounded-full p-1.5 text-[#5F6368] hover:bg-[#F1F3F4] hover:text-[#202124] transition-colors"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="mb-4 inline-flex h-11 w-11 items-center justify-center rounded-xl bg-[#E8F0FE] text-[#1A73E8]">
          <ShieldCheck className="h-6 w-6" />
        </div>

        <h2 id="google-auth-modal-title" className="font-display text-xl font-semibold text-[#202124]">
          Sign in with Google to continue
        </h2>
        <p className="mt-2 text-sm text-[#5F6368]">
          Sign in to <span className="font-medium text-[#1A73E8]">{authPrompt.actionLabel}</span>.
          After signing in, NOVA will automatically take you right back to continue.
        </p>

        {errorMsg && (
          <div className="mt-4 rounded-xl border border-[#FAD2CF] bg-[#FCE8E6] p-3 text-xs text-[#D93025]">
            {errorMsg}
          </div>
        )}

        <div className="mt-4 rounded-xl border border-[#E8EAED] bg-[#F8F9FA] p-3.5 text-xs text-[#5F6368]">
          <p className="font-semibold text-[#202124]">Minimal permissions only:</p>
          <p className="mt-1 leading-relaxed">
            NOVA requests only your email, display name, and avatar via Google OpenID Connect.
            We never request access to Gmail, Drive, or unrelated Google data.
          </p>
        </div>

        <div className="mt-6 flex flex-col gap-2.5">
          <a
            href={loginUrl}
            onClick={handleGoogleClick}
            aria-disabled={wakingServer}
            data-testid="google-signin-continue-btn"
            className="inline-flex w-full items-center justify-center gap-2.5 rounded-full border border-[#DADCE0] bg-white px-4 py-2.5 text-sm font-semibold text-[#202124] transition-colors hover:bg-[#F8F9FA] hover:border-[#AECBFA]"
          >
            {wakingServer ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin text-[#1A73E8]" />
                <span>Waking backend server...</span>
              </>
            ) : (
              <>
                <svg className="h-4 w-4" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                  />
                </svg>
                <span>Continue with Google</span>
              </>
            )}
          </a>

          {import.meta.env.DEV && (
            <button
              type="button"
              onClick={handleDevLogin}
              disabled={signingIn}
              data-testid="dev-signin-btn"
              className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#E8F0FE] px-4 py-2.5 text-xs font-semibold text-[#1967D2] transition-colors hover:bg-[#D2E3FC] disabled:opacity-50"
            >
              {signingIn ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <UserCheck className="h-3.5 w-3.5" />
              )}
              <span>Continue as Local Dev User (Dev Only)</span>
              <ArrowRight className="ml-auto h-3.5 w-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={closeAuthModal}
            className="w-full rounded-full px-4 py-2 text-sm font-medium text-[#5F6368] hover:bg-[#F1F3F4] transition-colors"
          >
            Continue exploring as Guest
          </button>
        </div>
      </div>
    </div>
  );
}
