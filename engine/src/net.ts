import { createHash, timingSafeEqual } from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';

/** Error saat ukuran body request/response melewati batas byte. */
export class PayloadTooLargeError extends Error {
  readonly limitBytes: number;
  constructor(label: string, limitBytes: number) {
    super(`ukuran ${label} melebihi batas ${limitBytes} byte`);
    this.limitBytes = limitBytes;
  }
}

/** Baca bilangan bulat positif dari `process.env[name]`; selain itu kembalikan `fallback`. */
export function envInt(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

/** Perbandingan string waktu-konstan tanpa membocorkan panjang secret (digest SHA-256 32 byte). */
export function safeEqual(given: string, expected: string): boolean {
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

let activeEnginePort: number | undefined;
export function setActiveEnginePort(port: number | undefined) {
  activeEnginePort = port;
}
function getEnginePort(): number {
  return activeEnginePort ?? envInt('PORT', 5050);
}

function parseIpv4(ip: string): [number, number, number, number] | null {
  if (!net.isIPv4(ip)) return null;
  const parts = ip.split('.').map(Number);
  return parts.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)
    ? [parts[0], parts[1], parts[2], parts[3]]
    : null;
}

/** Ekstrak oktet IPv4 baik dari alamat IPv4 murni maupun IPv4-mapped IPv6 (`::ffff:a.b.c.d` / `::ffff:xxxx:yyyy`). */
function toIpv4Octets(rawIp: string): [number, number, number, number] | null {
  const clean = rawIp.replace(/^\[|\]$/g, '').toLowerCase();
  const direct = parseIpv4(clean);
  if (direct) return direct;
  if (!clean.startsWith('::ffff:')) return null;
  const rest = clean.slice('::ffff:'.length);
  const dotted = parseIpv4(rest);
  if (dotted) return dotted;
  const hex = rest.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (!hex) return null;
  const hi = parseInt(hex[1], 16);
  const lo = parseInt(hex[2], 16);
  return [(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff];
}

/** Alamat yang selalu ditolak: cloud metadata/link-local (`169.254/16`, `fe80::/10`), `0.0.0.0/8`, unspecified, multicast/broadcast. */
export function isAlwaysBlockedIp(rawIp: string): boolean {
  const clean = rawIp.replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  const v4 = toIpv4Octets(clean);
  if (v4) {
    const [a, b] = v4;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 (cloud metadata IMDS & link-local)
    if (a >= 224) return true; // multicast & reserved/broadcast
    return false;
  }
  if (clean === '::' || clean === '0:0:0:0:0:0:0:0') return true;
  if (/^fe[89ab][0-9a-f]?:/.test(clean)) return true; // fe80::/10 link-local
  if (clean.startsWith('ff')) return true; // multicast IPv6
  if (clean === 'fd00:ec2::254') return true; // AWS IMDS IPv6
  return false;
}

export function isLoopbackIp(rawIp: string): boolean {
  const clean = rawIp.replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  const v4 = toIpv4Octets(clean);
  if (v4) return v4[0] === 127;
  return clean === '::1' || clean === '0:0:0:0:0:0:0:1';
}

export function isPrivateOrLoopbackIp(rawIp: string): boolean {
  if (isLoopbackIp(rawIp) || isAlwaysBlockedIp(rawIp)) return true;
  const clean = rawIp.replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  const v4 = toIpv4Octets(clean);
  if (v4) {
    const [a, b] = v4;
    if (a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  return /^f[cd][0-9a-f]{0,2}:/.test(clean); // fc00::/7 ULA
}

const METADATA_HOSTS = new Set(['metadata.google.internal', 'metadata', 'instance-data']);

function isHostAllowlisted(url: URL): boolean {
  const raw = process.env.ALLOWED_HOSTS;
  if (!raw) return false;
  const allowed = new Set(
    raw
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
  return allowed.has(url.host.toLowerCase()) || allowed.has(url.hostname.toLowerCase());
}

/** Validasi URL terhadap aturan SSRF (skema, kredensial URL, metadata cloud, self-call API admin engine, & jaringan privat opsional). */
export async function assertSafeUrl(rawUrl: string | URL): Promise<URL> {
  const url = rawUrl instanceof URL ? new URL(rawUrl.href) : new URL(rawUrl);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`skema URL "${url.protocol}" tidak diizinkan (hanya http: atau https:)`);
  }
  if (url.username || url.password) {
    throw new Error('URL tidak boleh menyertakan kredensial user:password');
  }
  const bareHost = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (METADATA_HOSTS.has(bareHost)) {
    throw new Error(`akses ke host metadata "${bareHost}" ditolak`);
  }

  const ips = net.isIP(bareHost)
    ? [bareHost]
    : (await dns.lookup(bareHost, { all: true })).map((r) => r.address);

  if (ips.length === 0) throw new Error(`gagal me-resolve host "${bareHost}"`);

  const targetPort = Number(url.port) || (url.protocol === 'https:' ? 443 : 80);
  const enginePort = getEnginePort();
  const blockPrivate = process.env.BLOCK_PRIVATE_NETWORKS === '1';
  const allowlisted = blockPrivate && isHostAllowlisted(url);

  for (const ip of ips) {
    if (isAlwaysBlockedIp(ip)) {
      throw new Error(`akses ke alamat terlarang "${ip}" ditolak`);
    }
    if (isLoopbackIp(ip) && targetPort === enginePort) {
      const isWebhook = url.pathname === '/webhook' || url.pathname.startsWith('/webhook/');
      if (!isWebhook) {
        throw new Error(`akses ke endpoint admin internal engine (${url.pathname}) ditolak`);
      }
    }
    if (blockPrivate && !allowlisted && isPrivateIpCheck(ip)) {
      throw new Error(`akses ke jaringan privat "${ip}" ditolak (BLOCK_PRIVATE_NETWORKS aktif)`);
    }
  }
  return url;
}

const isPrivateIpCheck = isPrivateOrLoopbackIp;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 5;

export type SafeFetchInit = RequestInit & {
  /** Nama header autentikasi kustom yang wajib dihapus jika redirect berpindah origin. */
  sensitiveHeaders?: string[];
};

/**
 * `fetch` dengan validasi SSRF pra-koneksi dan penanganan redirect manual (maks 5 hop).
 * Saat redirect berpindah origin, header autentikasi dilucuti agar secret tidak bocor ke pihak ketiga.
 */
export async function safeFetch(input: string | URL, init: SafeFetchInit = {}): Promise<Response> {
  const { sensitiveHeaders = [], ...rest } = init;
  let currentUrl = await assertSafeUrl(input);
  let method = (rest.method ?? 'GET').toUpperCase();
  let body = rest.body;
  const headers = new Headers(rest.headers);

  for (let hop = 0; ; hop++) {
    const res = await fetch(currentUrl, { ...rest, method, body, headers, redirect: 'manual' });
    if (!REDIRECT_STATUSES.has(res.status)) return res;
    const location = res.headers.get('location');
    if (!location) return res;
    await res.body?.cancel().catch(() => {});
    if (hop >= MAX_REDIRECTS) throw new Error(`terlalu banyak redirect (maks ${MAX_REDIRECTS})`);

    const nextUrl = await assertSafeUrl(new URL(location, currentUrl));
    if (nextUrl.origin !== currentUrl.origin) {
      headers.delete('authorization');
      headers.delete('cookie');
      headers.delete('proxy-authorization');
      for (const h of sensitiveHeaders) headers.delete(h);
    }
    if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
      method = 'GET';
      body = undefined;
      headers.delete('content-type');
      headers.delete('content-length');
    }
    currentUrl = nextUrl;
  }
}

/** Baca stream menjadi teks UTF-8 dengan batas ukuran ketat (`PayloadTooLargeError` jika terlampaui). */
export async function readLimitedText(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number,
  label: string,
  contentLength?: string | null,
): Promise<string> {
  const declared = contentLength ? Number(contentLength) : NaN;
  if (Number.isFinite(declared) && declared > maxBytes) {
    await body?.cancel().catch(() => {});
    throw new PayloadTooLargeError(label, maxBytes);
  }
  if (!body) return '';
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new PayloadTooLargeError(label, maxBytes);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString('utf8');
}
