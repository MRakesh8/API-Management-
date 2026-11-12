import {
  verifyGoogleIdToken,
  type VerifiedGoogleIdentity,
} from '@nova/security';
import type { ControlPlaneConfig } from './config.js';

export interface GoogleAuthUrlParams {
  state: string;
  nonce: string;
  codeChallenge: string;
}

export interface GoogleCodeExchangeParams {
  code: string;
  codeVerifier: string;
  expectedNonce: string;
}

export interface GoogleOidcProvider {
  buildAuthUrl(params: GoogleAuthUrlParams): string;
  exchangeAndVerifyIdToken(params: GoogleCodeExchangeParams): Promise<VerifiedGoogleIdentity>;
}

export class OAuthExchangeError extends Error {
  constructor(
    message: string,
    public readonly isTimeout = false,
  ) {
    super(message);
    this.name = 'OAuthExchangeError';
  }
}

export interface CreateGoogleOidcOptions {
  tokenEndpointUrl?: string;
  timeoutMs?: number;
}

export function createGoogleOidcProvider(
  config: ControlPlaneConfig,
  options: CreateGoogleOidcOptions = {},
): GoogleOidcProvider {
  const tokenEndpointUrl = options.tokenEndpointUrl ?? 'https://oauth2.googleapis.com/token';
  const timeoutMs = options.timeoutMs ?? 10_000;

  return {
    buildAuthUrl({ state, nonce, codeChallenge }) {
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.searchParams.set('client_id', config.googleClientId);
      url.searchParams.set('redirect_uri', config.googleRedirectUri);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('scope', 'openid email profile');
      url.searchParams.set('code_challenge', codeChallenge);
      url.searchParams.set('code_challenge_method', 'S256');
      url.searchParams.set('state', state);
      url.searchParams.set('nonce', nonce);
      url.searchParams.set('access_type', 'online');
      url.searchParams.set('prompt', 'select_account');
      return url.toString();
    },

    async exchangeAndVerifyIdToken({ code, codeVerifier, expectedNonce }) {
      const body = new URLSearchParams({
        code,
        client_id: config.googleClientId,
        client_secret: config.googleClientSecret,
        redirect_uri: config.googleRedirectUri,
        grant_type: 'authorization_code',
        code_verifier: codeVerifier,
      });

      let tokenRes: Response;
      try {
        tokenRes = await fetch(tokenEndpointUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString(),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        const isTimeout =
          err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
        throw new OAuthExchangeError(
          isTimeout
            ? 'Google OAuth token exchange timed out.'
            : 'Unable to reach Google OAuth token endpoint.',
          isTimeout,
        );
      }

      if (!tokenRes.ok) {
        throw new OAuthExchangeError(`Google token exchange failed with status ${tokenRes.status}.`);
      }

      const tokenJson = (await tokenRes.json().catch(() => ({}))) as { id_token?: unknown };
      if (typeof tokenJson.id_token !== 'string' || tokenJson.id_token.length === 0) {
        throw new OAuthExchangeError('Google token response did not include an id_token.');
      }

      return verifyGoogleIdToken(tokenJson.id_token, {
        clientId: config.googleClientId,
        expectedNonce,
      });
    },
  };
}
