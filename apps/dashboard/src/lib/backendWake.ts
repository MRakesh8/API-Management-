async function waitForServiceReady(healthUrl: string, maxWaitMs = 65_000): Promise<boolean> {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8_000);
      const res = await fetch(healthUrl, {
        credentials: 'include',
        signal: controller.signal,
      }).finally(() => clearTimeout(timer));

      if (res.ok) {
        return true;
      }
    } catch {
      // Service still waking or transient network error; retry until deadline.
    }

    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await new Promise((resolve) => setTimeout(resolve, Math.min(2_500, remaining)));
  }

  return false;
}

/**
 * Pings the Control Plane health endpoint to wake Render Free instances from sleep
 * before navigating to Google OAuth, preventing raw 503 cold-start interstitial pages.
 */
export function warmControlPlane(): void {
  void fetch('/api/cp/health', { credentials: 'include' }).catch(() => undefined);
}

export async function waitForControlPlaneReady(maxWaitMs = 65_000): Promise<boolean> {
  return waitForServiceReady('/api/cp/health', maxWaitMs);
}

/**
 * Pings the AI Gateway health endpoint to pre-warm Render Free instances before chat/playground calls.
 */
export function warmGateway(): void {
  void fetch('/v1/health').catch(() => undefined);
}

export async function waitForGatewayReady(maxWaitMs = 65_000): Promise<boolean> {
  return waitForServiceReady('/v1/health', maxWaitMs);
}
