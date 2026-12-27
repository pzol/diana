import { timingSafeEqualString } from "./jwksAuth";

function normalizeIp(raw: string): string {
  let ip = raw.trim().toLowerCase();
  if (!ip) return "";

  // Strip IPv6 brackets and optional port (e.g. "[::1]:8000" -> "::1")
  if (ip.startsWith("[")) {
    const closeIdx = ip.indexOf("]");
    if (closeIdx > 1) {
      ip = ip.slice(1, closeIdx);
    }
  }

  // Strip IPv6 zone index (e.g. "fe80::1%en0" -> "fe80::1")
  const zoneIdx = ip.indexOf("%");
  if (zoneIdx > 0) {
    ip = ip.slice(0, zoneIdx);
  }

  // Unwrap IPv4-mapped IPv6 (e.g. "::ffff:127.0.0.1" -> "127.0.0.1")
  if (ip.startsWith("::ffff:")) {
    ip = ip.slice("::ffff:".length);
  }

  // Strip port from IPv4 (e.g. "127.0.0.1:54321" -> "127.0.0.1")
  if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(ip)) {
    const colonIdx = ip.lastIndexOf(":");
    ip = ip.slice(0, colonIdx);
  }

  return ip;
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number.parseInt(part, 10);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    octets.push(n);
  }
  const [a, b, c, d] = octets;
  if (a === undefined || b === undefined || c === undefined || d === undefined) return null;
  return [a, b, c, d];
}

/**
 * Returns true when `ip` represents a loopback, Tailscale CGNAT (100.64.0.0/10),
 * or RFC1918 / IPv6 ULA / IPv6 link-local address.
 */
export function isPrivateOrInternalIp(ip: string): boolean {
  const normalized = normalizeIp(ip);
  if (!normalized) return false;
  if (normalized === "::1") {
    return true;
  }

  const ipv4 = parseIpv4Octets(normalized);
  if (ipv4) {
    const [a, b] = ipv4;
    // Loopback: 127.0.0.0/8
    if (a === 127) return true;
    // RFC1918: 10.0.0.0/8
    if (a === 10) return true;
    // Tailscale CGNAT: 100.64.0.0/10 (100.64.* - 100.127.*)
    if (a === 100 && b >= 64 && b <= 127) return true;
    // RFC1918: 172.16.0.0/12 (172.16.* - 172.31.*)
    if (a === 172 && b >= 16 && b <= 31) return true;
    // RFC1918: 192.168.0.0/16
    if (a === 192 && b === 168) return true;
    return false;
  }

  // IPv6 ULA (fc00::/7) and Link-Local (fe80::/10)
  if (normalized.includes(":")) {
    if (/^f[cd][0-9a-f]{2}:/.test(normalized)) return true;
    if (/^fe[89ab][0-9a-f]:/.test(normalized)) return true;
  }

  return false;
}

function extractHostWithoutPort(rawHost: string): string {
  const host = rawHost.trim().toLowerCase();
  if (!host) return "";
  if (host.startsWith("[")) {
    const closeIdx = host.indexOf("]");
    return closeIdx > 1 ? host.slice(1, closeIdx) : "";
  }
  const colonIdx = host.lastIndexOf(":");
  if (colonIdx > 0 && host.indexOf(":") === colonIdx) {
    return host.slice(0, colonIdx);
  }
  return host;
}

function isInternalHostHeader(rawHost: string): boolean {
  const hostname = extractHostWithoutPort(rawHost);
  if (!hostname) return false;
  if (hostname === "localhost") return true;
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.ts\.net$/.test(hostname)) return true;
  return isPrivateOrInternalIp(hostname);
}

function hasValidSyncBearerToken(headers: Headers): boolean {
  const expected = process.env.DIANA_SYNC_TOKEN?.trim();
  if (!expected) return false;

  const authHeader = headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  const provided = match?.[1]?.trim();
  if (!provided) return false;

  return timingSafeEqualString(expected, provided);
}

/**
 * Checks whether the incoming request headers belong to an internal/private client
 * (loopback, Tailscale CGNAT, RFC1918 LAN) or carry a valid `DIANA_SYNC_TOKEN` bearer token.
 *
 * Never trusts `CF-Connecting-IP` and always denies public Tailscale Funnel traffic unless
 * authorized with `DIANA_SYNC_TOKEN`. Fails closed when no trusted internal signal is present.
 */
export function isInternalHeaders(headers: Headers): boolean {
  if (hasValidSyncBearerToken(headers)) {
    return true;
  }

  const funnelHeader = headers.get("tailscale-funnel-request")?.trim();
  if (funnelHeader) {
    return false;
  }

  const xff = headers.get("x-forwarded-for");
  if (xff !== null) {
    const parts = xff
      .split(",")
      .map((p) => p.trim())
      .filter((p) => p.length > 0);
    const rightmost = parts[parts.length - 1];
    return rightmost ? isPrivateOrInternalIp(rightmost) : false;
  }

  const realIp = headers.get("x-real-ip");
  if (realIp !== null) {
    return isPrivateOrInternalIp(realIp);
  }

  const host = headers.get("host");
  if (host) {
    return isInternalHostHeader(host);
  }

  return false;
}

export function isInternalOrAuthorizedRequest(request: Request): boolean {
  return isInternalHeaders(request.headers);
}
