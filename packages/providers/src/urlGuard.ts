import dns from 'node:dns';
import net from 'node:net';

export class SsrBlockedError extends Error {
  constructor(message: string, public readonly code = 'SSRF_BLOCKED') {
    super(message);
    this.name = 'SsrBlockedError';
  }
}

export class ResponseTooLargeError extends Error {
  constructor(message = 'Upstream response exceeded 1 MB size limit.', public readonly code = 'RESPONSE_TOO_LARGE') {
    super(message);
    this.name = 'ResponseTooLargeError';
  }
}

/**
 * Checks whether an IPv4 address string falls into private, loopback, link-local,
 * CGNAT, multicast, or reserved CIDRs.
 */
function isForbiddenIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => Number.isNaN(p) || p < 0 || p > 255)) {
    return true;
  }
  const b0 = parts[0]!;
  const b1 = parts[1]!;
  if (b0 === 0) return true; // 0.0.0.0/8
  if (b0 === 10) return true; // 10.0.0.0/8
  if (b0 === 100 && b1 >= 64 && b1 <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (b0 === 127) return true; // 127.0.0.0/8 (loopback)
  if (b0 === 169 && b1 === 254) return true; // 169.254.0.0/16 (link-local, cloud metadata)
  if (b0 === 172 && b1 >= 16 && b1 <= 31) return true; // 172.16.0.0/12
  if (b0 === 192 && b1 === 0) return true; // 192.0.0.0/24
  if (b0 === 192 && b1 === 168) return true; // 192.168.0.0/16
  if (b0 >= 224 && b0 <= 239) return true; // 224.0.0.0/4 (multicast)
  if (b0 >= 240) return true; // 240.0.0.0/4 (reserved)
  return false;
}

/**
 * Checks whether an IPv6 address falls into loopback, private, link-local,
 * multicast, or IPv4-mapped IPv6 ranges.
 */
export function isForbiddenIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase();
  const family = net.isIP(ip);
  if (family === 0) {
    return true;
  }

  if (family === 4) {
    return isForbiddenIpv4(ip);
  }

  // IPv6 checks
  if (ip === '::' || ip === '::1' || ip === '0:0:0:0:0:0:0:0' || ip === '0:0:0:0:0:0:0:1') {
    return true; // unspecified or loopback
  }

  // Handle IPv4-mapped IPv6: ::ffff:127.0.0.1 or ::ffff:7f00:1
  const mappedDottedMatch = ip.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (mappedDottedMatch && mappedDottedMatch[1]) {
    return isForbiddenIpv4(mappedDottedMatch[1]);
  }

  const mappedHexMatch = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHexMatch && mappedHexMatch[1] && mappedHexMatch[2]) {
    const high = parseInt(mappedHexMatch[1], 16);
    const low = parseInt(mappedHexMatch[2], 16);
    const b0 = (high >> 8) & 0xff;
    const b1 = high & 0xff;
    const b2 = (low >> 8) & 0xff;
    const b3 = low & 0xff;
    return isForbiddenIpv4(`${b0}.${b1}.${b2}.${b3}`);
  }

  // ULA fc00::/7 (fc00:: - fdff::)
  if (ip.startsWith('fc') || ip.startsWith('fd')) {
    return true;
  }

  // Link-local fe80::/10 (fe80:: - febf::)
  if (ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) {
    return true;
  }

  // Multicast ff00::/8
  if (ip.startsWith('ff')) {
    return true;
  }

  return false;
}

export interface UrlGuardOptions {
  allowHosts?: string[];
  lookupFn?: (
    hostname: string,
    options: { all: boolean },
  ) => Promise<Array<{ address: string; family: number }>>;
}

/**
 * Validates that an outbound provider URL uses HTTPS, targets strictly allowlisted hostnames,
 * does not include userinfo, and resolves only to non-private, non-loopback IP addresses.
 */
export async function assertSafeProviderUrl(
  urlStr: string,
  options: UrlGuardOptions = {},
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    throw new SsrBlockedError('Malformed provider URL.');
  }

  if (parsed.protocol !== 'https:') {
    throw new SsrBlockedError('Insecure protocol; only HTTPS is permitted for provider requests.');
  }

  if (parsed.username || parsed.password) {
    throw new SsrBlockedError('Userinfo (credentials in URL) is strictly forbidden.');
  }

  if (parsed.port && parsed.port !== '443') {
    throw new SsrBlockedError('Non-standard port is forbidden for provider requests.');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (hostname.endsWith('.')) {
    throw new SsrBlockedError('Trailing dot in provider hostname is forbidden.');
  }

  if (net.isIP(hostname) !== 0) {
    throw new SsrBlockedError('Direct IP literal hostnames are forbidden for provider requests.');
  }

  const allowHosts = (options.allowHosts ?? ['generativelanguage.googleapis.com']).map((h) =>
    h.toLowerCase(),
  );
  if (!allowHosts.includes(hostname)) {
    throw new SsrBlockedError(`Hostname "${hostname}" is not in the approved provider allowlist.`);
  }

  // DNS pre-flight verification
  const lookup =
    options.lookupFn ??
    (async (host) => {
      const records = await dns.promises.lookup(host, { all: true });
      return records;
    });

  let resolvedRecords: Array<{ address: string; family: number }>;
  try {
    resolvedRecords = await lookup(hostname, { all: true });
  } catch (dnsErr) {
    throw new SsrBlockedError(
      `DNS lookup failed for ${hostname}: ${dnsErr instanceof Error ? dnsErr.message : String(dnsErr)}`,
    );
  }

  if (!resolvedRecords || resolvedRecords.length === 0) {
    throw new SsrBlockedError(`DNS resolution returned zero address records for ${hostname}.`);
  }

  for (const record of resolvedRecords) {
    if (isForbiddenIp(record.address)) {
      throw new SsrBlockedError(
        `Hostname ${hostname} resolved to forbidden private/internal address ${record.address}.`,
      );
    }
  }

  return parsed;
}

/**
 * Streams response body with an enforced hard byte count cap (default 1 MB),
 * canceling the reader and aborting immediately if response body exceeds the limit
 * even when Content-Length is missing or chunked transfer encoding is used.
 */
export async function readStreamWithLimit(
  response: Response,
  maxBytes = 1_048_576, // 1 MB
): Promise<string> {
  const clHeader = response.headers.get('content-length');
  if (clHeader) {
    const cl = Number(clHeader);
    if (!Number.isNaN(cl) && cl > maxBytes) {
      throw new ResponseTooLargeError();
    }
  }

  if (!response.body) {
    return '';
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  const decoder = new TextDecoder('utf-8');

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel();
          throw new ResponseTooLargeError();
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return decoder.decode(combined);
}
