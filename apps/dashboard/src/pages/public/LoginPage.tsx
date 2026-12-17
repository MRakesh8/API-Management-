import React, { useEffect, useState } from 'react';
import { ArrowRight, Cpu, Loader2, Lock, UserCheck } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { buildGoogleLoginStartUrl, useAuth } from '../../context/AuthContext';
import { waitForControlPlaneReady, warmControlPlane } from '../../lib/backendWake';
import { sanitizeReturnTo } from '../../lib/navigation';

export function LoginPage() {
  const { authenticated, devLogin } = useAuth();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [signingIn, setSigningIn] = useState(false);
  const [wakingServer, setWakingServer] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const safeReturnTo = sanitizeReturnTo(searchParams.get('returnTo'), '/projects');
  const oauthError = searchParams.get('error');
  const googleStartUrl = buildGoogleLoginStartUrl(safeReturnTo);

  useEffect(() => {
    warmControlPlane();
  }, []);

  useEffect(() => {
    if (authenticated) {
      navigate(safeReturnTo, { replace: true });
    }
  }, [authenticated, navigate, safeReturnTo]);

  const handleGoogleSignIn = async (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    if (wakingServer) return;
    setWakingServer(true);
    setErrorMsg(null);
    const ready = await waitForControlPlaneReady();
    if (!ready) {
      setErrorMsg('Backend server is still waking up. Please wait a moment and click Continue with Google again.');
      setWakingServer(false);
      return;
    }
    window.location.assign(googleStartUrl);
  };

  const handleDevLogin = async () => {
    try {
      setSigningIn(true);
      setErrorMsg(null);
      await devLogin();
      navigate(safeReturnTo, { replace: true });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="relative min-h-[75vh] flex items-center justify-center py-12 px-4">
      <div className="w-full max-w-md rounded-2xl border border-[#DADCE0] bg-white p-8 shadow-sm">
        <div className="flex items-center gap-3 mb-6">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#E8F0FE] text-[#1A73E8]">
            <Cpu className="h-6 w-6" />
          </div>
          <div>
            <h1 className="font-display text-xl font-bold tracking-tight text-[#202124]">Sign in to NOVA</h1>
            <p className="text-xs font-medium text-[#5F6368]">Intelligent AI API Hub</p>
          </div>
        </div>

        <p className="text-xs leading-relaxed text-[#5F6368]">
          Authenticate to manage your AI Gateway projects, issue scoped NOVA Project Keys, and securely store
          provider credentials in the encrypted vault.
        </p>

        {oauthError && (
          <div className="mt-4 rounded-xl border border-[#FAD2CF] bg-[#FCE8E6] p-3 text-xs text-[#D93025]">
            Google sign-in was canceled or could not be completed. Please try again.
          </div>
        )}

        {errorMsg && (
          <div className="mt-4 rounded-xl border border-[#FAD2CF] bg-[#FCE8E6] p-3 text-xs text-[#D93025]">
            {errorMsg}
          </div>
        )}

        <div className="mt-6 space-y-3">
          <a
            href={googleStartUrl}
            onClick={handleGoogleSignIn}
            aria-disabled={wakingServer}
            data-testid="login-page-google-btn"
            className="inline-flex w-full items-center justify-center gap-2.5 rounded-full border border-[#DADCE0] bg-white px-4 py-3 text-xs font-semibold text-[#202124] transition-colors hover:bg-[#F8F9FA] hover:border-[#AECBFA] active:scale-[0.99]"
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
                Continue with Google
              </>
            )}
          </a>

          {import.meta.env.DEV && (
            <div className="pt-3 border-t border-[#E8EAED]">
              <button
                type="button"
                onClick={handleDevLogin}
                disabled={signingIn}
                data-testid="login-page-dev-btn"
                className="inline-flex w-full items-center justify-center gap-2 rounded-full bg-[#E8F0FE] px-4 py-2.5 text-xs font-semibold text-[#1967D2] transition-colors hover:bg-[#D2E3FC] disabled:opacity-50"
              >
                {signingIn ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <UserCheck className="h-4 w-4" />
                )}
                <span>Continue as Local Dev User (Dev Only)</span>
                <ArrowRight className="ml-auto h-4 w-4" />
              </button>
            </div>
          )}
        </div>

        <div className="mt-8 border-t border-[#E8EAED] pt-4 flex items-center justify-between text-[11px] text-[#5F6368]">
          <span className="flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 text-[#1E8E3E]" />
            Encrypted Sessions
          </span>
          <span className="font-mono">PKCE &bull; HttpOnly Cookie</span>
        </div>
      </div>
    </div>
  );
}
