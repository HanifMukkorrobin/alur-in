"""Proteksi SSRF, redirect aman, perbandingan secret waktu-konstan, & batas byte stream."""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import ipaddress
import os
import re
import socket
from collections.abc import Iterable, Mapping
from typing import Any
from urllib.parse import urljoin, urlsplit

import httpx
import httpx2

METADATA_HOSTS = frozenset({"metadata.google.internal", "metadata", "instance-data"})
REDIRECT_STATUSES = frozenset({301, 302, 303, 307, 308})
MAX_REDIRECTS = 5
_IPV4_HEX_RE = re.compile(r"^([0-9a-f]{1,4}):([0-9a-f]{1,4})$")

_active_engine_port: int | None = None


class PayloadTooLargeError(Exception):
    """Dilempar saat ukuran body request/response melewati batas byte."""

    def __init__(self, label: str, limit_bytes: int) -> None:
        super().__init__(f"ukuran {label} melebihi batas {limit_bytes} byte")
        self.limit_bytes = limit_bytes


def env_int(name: str, fallback: int) -> int:
    """Baca bilangan bulat positif dari os.environ[name]; selain itu kembalikan fallback."""
    raw = os.environ.get(name, "").strip()
    if not raw:
        return fallback
    try:
        n = int(raw)
        return n if n > 0 else fallback
    except ValueError:
        return fallback


def safe_equal(given: str, expected: str) -> bool:
    """Perbandingan string waktu-konstan tanpa membocorkan panjang secret (digest SHA-256 32 byte)."""
    a = hashlib.sha256(given.encode("utf-8")).digest()
    b = hashlib.sha256(expected.encode("utf-8")).digest()
    return hmac.compare_digest(a, b)


def set_active_engine_port(port: int | None) -> None:
    global _active_engine_port
    _active_engine_port = port


def get_engine_port() -> int:
    return _active_engine_port if _active_engine_port is not None else env_int("PORT", 5050)


def _clean_ip_str(raw_ip: str) -> str:
    return raw_ip.strip().strip("[]").split("%", 1)[0].lower()


def _to_ipv4_octets(raw_ip: str) -> tuple[int, int, int, int] | None:
    clean = _clean_ip_str(raw_ip)
    try:
        addr = ipaddress.ip_address(clean)
        if isinstance(addr, ipaddress.IPv4Address):
            b = addr.packed
            return (b[0], b[1], b[2], b[3])
        if isinstance(addr, ipaddress.IPv6Address) and addr.ipv4_mapped is not None:
            b = addr.ipv4_mapped.packed
            return (b[0], b[1], b[2], b[3])
        return None
    except ValueError:
        pass

    if clean.startswith("::ffff:"):
        rest = clean[len("::ffff:") :]
        m = _IPV4_HEX_RE.match(rest)
        if m:
            hi = int(m.group(1), 16)
            lo = int(m.group(2), 16)
            return ((hi >> 8) & 0xFF, hi & 0xFF, (lo >> 8) & 0xFF, lo & 0xFF)
    return None


def is_always_blocked_ip(raw_ip: str) -> bool:
    """Alamat yang selalu ditolak: cloud metadata/link-local (169.254/16, fe80::/10), 0.0.0.0/8, multicast."""
    clean = _clean_ip_str(raw_ip)
    v4 = _to_ipv4_octets(clean)
    if v4 is not None:
        a, b, _, _ = v4
        if a == 0:
            return True
        if a == 169 and b == 254:
            return True
        if a >= 224:
            return True
        return False

    if clean in ("::", "0:0:0:0:0:0:0:0"):
        return True
    try:
        addr = ipaddress.ip_address(clean)
        if isinstance(addr, ipaddress.IPv6Address):
            if addr.is_unspecified or addr.is_link_local or addr.is_multicast:
                return True
            if clean == "fd00:ec2::254":
                return True
    except ValueError:
        if re.match(r"^fe[89ab][0-9a-f]?:", clean) or clean.startswith("ff"):
            return True
    return False


def is_loopback_ip(raw_ip: str) -> bool:
    clean = _clean_ip_str(raw_ip)
    v4 = _to_ipv4_octets(clean)
    if v4 is not None:
        return v4[0] == 127
    try:
        addr = ipaddress.ip_address(clean)
        return addr.is_loopback
    except ValueError:
        return clean in ("::1", "0:0:0:0:0:0:0:1")


def is_private_or_loopback_ip(raw_ip: str) -> bool:
    if is_loopback_ip(raw_ip) or is_always_blocked_ip(raw_ip):
        return True
    clean = _clean_ip_str(raw_ip)
    v4 = _to_ipv4_octets(clean)
    if v4 is not None:
        a, b, _, _ = v4
        if a == 10:
            return True
        if a == 172 and 16 <= b <= 31:
            return True
        if a == 192 and b == 168:
            return True
        if a == 100 and 64 <= b <= 127:
            return True
        return False
    try:
        addr = ipaddress.ip_address(clean)
        if isinstance(addr, ipaddress.IPv6Address):
            return addr.is_private
    except ValueError:
        pass
    return bool(re.match(r"^f[cd][0-9a-f]{0,2}:", clean))


def _is_ip_literal(host: str) -> bool:
    try:
        ipaddress.ip_address(host.strip("[]").split("%", 1)[0])
        return True
    except ValueError:
        return False


def _is_host_allowlisted(netloc: str, hostname: str) -> bool:
    raw = os.environ.get("ALLOWED_HOSTS", "")
    if not raw:
        return False
    allowed = {s.strip().lower() for s in raw.split(",") if s.strip()}
    return netloc.lower() in allowed or hostname.lower() in allowed


async def _resolve_ips(hostname: str, port: int) -> list[str]:
    if _is_ip_literal(hostname):
        return [hostname]
    loop = asyncio.get_running_loop()
    try:
        infos = await loop.getaddrinfo(hostname, port, type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise ValueError(f'gagal me-resolve host "{hostname}"') from exc
    ips: list[str] = []
    seen: set[str] = set()
    for info in infos:
        sockaddr = info[4]
        ip = str(sockaddr[0])
        if ip not in seen:
            seen.add(ip)
            ips.append(ip)
    if not ips:
        raise ValueError(f'gagal me-resolve host "{hostname}"')
    return ips


async def assert_safe_url(raw_url: str) -> str:
    """Validasi URL terhadap aturan SSRF (skema, kredensial, metadata, self-call admin, & jaringan privat)."""
    parsed = urlsplit(raw_url)
    scheme = parsed.scheme.lower()
    if scheme not in ("http", "https"):
        raise ValueError(f'skema URL "{scheme}:" tidak diizinkan (hanya http: atau https:)')
    if parsed.username or parsed.password:
        raise ValueError("URL tidak boleh menyertakan kredensial user:password")
    if not parsed.hostname:
        raise ValueError("URL tidak memiliki host yang valid")

    bare_host = parsed.hostname.strip("[]").lower()
    if bare_host in METADATA_HOSTS:
        raise ValueError(f'akses ke host metadata "{bare_host}" ditolak')

    target_port = parsed.port or (443 if scheme == "https" else 80)
    ips = await _resolve_ips(bare_host, target_port)
    engine_port = get_engine_port()
    block_private = os.environ.get("BLOCK_PRIVATE_NETWORKS") == "1"
    allowlisted = block_private and _is_host_allowlisted(parsed.netloc, bare_host)
    path = parsed.path or "/"

    for ip in ips:
        if is_always_blocked_ip(ip):
            raise ValueError(f'akses ke alamat terlarang "{ip}" ditolak')
        if is_loopback_ip(ip) and target_port == engine_port:
            is_webhook = path == "/webhook" or path.startswith("/webhook/")
            if not is_webhook:
                raise ValueError(f"akses ke endpoint admin internal engine ({path}) ditolak")
        if block_private and not allowlisted and is_private_or_loopback_ip(ip):
            raise ValueError(f'akses ke jaringan privat "{ip}" ditolak (BLOCK_PRIVATE_NETWORKS aktif)')

    return raw_url


def _origin_of(url: str) -> tuple[str, str, int]:
    p = urlsplit(url)
    scheme = p.scheme.lower()
    host = (p.hostname or "").lower()
    port = p.port or (443 if scheme == "https" else 80)
    return (scheme, host, port)


async def read_limited_response_text(response: httpx.Response, max_bytes: int, label: str) -> str:
    """Baca body response httpx menjadi UTF-8 sambil menegakkan batas MAX_RESPONSE_BYTES."""
    declared_raw = response.headers.get("content-length")
    if declared_raw:
        try:
            if int(declared_raw) > max_bytes:
                raise PayloadTooLargeError(label, max_bytes)
        except ValueError:
            pass

    chunks: list[bytes] = []
    total = 0
    async for chunk in response.aiter_bytes():
        total += len(chunk)
        if total > max_bytes:
            raise PayloadTooLargeError(label, max_bytes)
        chunks.append(chunk)
    return b"".join(chunks).decode("utf-8", errors="replace")


class SafeAsyncTransport(httpx.AsyncBaseTransport):
    """Transport httpx dengan validasi SSRF pra-koneksi."""

    def __init__(self, inner: httpx.AsyncBaseTransport | None = None) -> None:
        self._inner = inner or httpx.AsyncHTTPTransport()

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        await assert_safe_url(str(request.url))
        return await self._inner.handle_async_request(request)

    async def aclose(self) -> None:
        await self._inner.aclose()


class SafeSdkAsyncTransport(httpx2.AsyncBaseTransport):
    """Transport httpx2 dengan validasi SSRF pra-koneksi (untuk SDK OpenAI & Anthropic)."""

    def __init__(self, inner: httpx2.AsyncBaseTransport | None = None) -> None:
        self._inner = inner or httpx2.AsyncHTTPTransport()

    async def handle_async_request(self, request: httpx2.Request) -> httpx2.Response:
        await assert_safe_url(str(request.url))
        return await self._inner.handle_async_request(request)

    async def aclose(self) -> None:
        await self._inner.aclose()


async def safe_request(
    method: str,
    url: str,
    *,
    headers: Mapping[str, str] | None = None,
    content: bytes | str | None = None,
    timeout: float = 30.0,
    sensitive_headers: Iterable[str] = (),
    max_response_bytes: int | None = None,
) -> tuple[int, httpx.Headers, str]:
    """
    HTTP request dengan validasi SSRF pra-koneksi, penanganan redirect manual (maks 5 hop),
    pelucutan header sensitif lintas origin, dan batas byte respons.
    """
    current_url = await assert_safe_url(url)
    cur_method = method.upper()
    cur_content = content
    cur_headers = httpx.Headers(headers or {})
    sensitive_lower = [h.lower() for h in sensitive_headers]
    limit = max_response_bytes if max_response_bytes is not None else env_int("MAX_RESPONSE_BYTES", 5 * 1024 * 1024)

    async with httpx.AsyncClient(follow_redirects=False, timeout=httpx.Timeout(timeout)) as client:
        for hop in range(MAX_REDIRECTS + 1):
            async with client.stream(cur_method, current_url, headers=cur_headers, content=cur_content) as res:
                if res.status_code not in REDIRECT_STATUSES or not res.headers.get("location"):
                    text = await read_limited_response_text(res, limit, f"respons HTTP dari {current_url}")
                    return res.status_code, res.headers, text

                location = res.headers["location"]
                if hop >= MAX_REDIRECTS:
                    raise ValueError(f"terlalu banyak redirect (maks {MAX_REDIRECTS})")

                next_url = await assert_safe_url(urljoin(current_url, location))
                if _origin_of(next_url) != _origin_of(current_url):
                    for key in ("authorization", "cookie", "proxy-authorization", *sensitive_lower):
                        cur_headers.pop(key, None)

                if res.status_code == 303 or (res.status_code in (301, 302) and cur_method == "POST"):
                    cur_method = "GET"
                    cur_content = None
                    cur_headers.pop("content-type", None)
                    cur_headers.pop("content-length", None)

                current_url = next_url

    raise ValueError(f"terlalu banyak redirect (maks {MAX_REDIRECTS})")


async def safe_request_raw(
    method: str,
    url: str,
    *,
    headers: Mapping[str, str] | None = None,
    content: bytes | str | None = None,
    timeout: float = 30.0,
) -> httpx.Response:
    """Versi ringkas untuk notifikasi webhook yang tidak butuh membaca body penuh."""
    status_code, res_headers, text = await safe_request(
        method, url, headers=headers, content=content, timeout=timeout, max_response_bytes=65_536
    )
    return httpx.Response(status_code=status_code, headers=res_headers, content=text.encode("utf-8"))


async def read_limited_request_body(request: Any, max_bytes: int, label: str = "body request") -> bytes:
    """Baca body request FastAPI/Starlette dengan batas ukuran ketat."""
    declared = request.headers.get("content-length")
    if declared:
        try:
            if int(declared) > max_bytes:
                raise PayloadTooLargeError(label, max_bytes)
        except ValueError:
            pass

    chunks: list[bytes] = []
    total = 0
    async for chunk in request.stream():
        total += len(chunk)
        if total > max_bytes:
            raise PayloadTooLargeError(label, max_bytes)
        chunks.append(chunk)
    return b"".join(chunks)
