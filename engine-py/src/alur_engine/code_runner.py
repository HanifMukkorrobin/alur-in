"""Eksekutor subprocess terisolasi (quickjs-ng + env={}) untuk Code Node."""

from __future__ import annotations

import asyncio
import json
import sys
from typing import Any

from alur_engine.net import PayloadTooLargeError, env_int

# Skrip bootstrap dijalankan di subprocess Python terpisah dengan env={}:
# 1. `env={}` memastikan tidak ada variabel lingkungan engine/OS di memori subprocess.
# 2. `quickjs.Context()` adalah VM ES2020 murni tanpa modul `fs`, `process`, `require`, `fetch`, atau jaringan.
# 3. `set_memory_limit`, `set_time_limit`, `set_max_stack_size` membatasi RAM/CPU/stack di dalam VM,
#    ditambah hard kill (`proc.kill()`) dari proses induk bila melewati batas waktu.
_BOOTSTRAP = r"""
import json, sys, quickjs

raw = sys.stdin.read()
try:
    data = json.loads(raw)
    code = data["code"]
    items_json = data["itemsJson"]
    timeout_ms = int(data["timeoutMs"])
    max_memory_mb = int(data["maxMemoryMb"])

    ctx = quickjs.Context()
    ctx.set_memory_limit(max_memory_mb * 1024 * 1024)
    ctx.set_time_limit(max(0.001, timeout_ms / 1000.0))
    ctx.set_max_stack_size(1024 * 1024)

    ctx.set("__itemsJson", items_json)
    script = (
        "(function () {\n"
        "  const __fn = function (items) {\n"
        + code
        + "\n  };\n"
        "  const __res = __fn(JSON.parse(__itemsJson));\n"
        "  if (!Array.isArray(__res)) throw new Error('code harus me-return array objek');\n"
        "  const __out = JSON.stringify(__res);\n"
        "  if (typeof __out !== 'string') throw new Error('code harus me-return array objek');\n"
        "  return __out;\n"
        "})()"
    )
    result_json = ctx.eval(script)
    if not isinstance(result_json, str):
        raise ValueError("code harus me-return array objek")
    sys.stdout.write(result_json)
except quickjs.JSException as exc:
    msg = str(exc).splitlines()[0].strip() if str(exc) else str(exc)
    sys.stderr.write(msg)
    sys.exit(2)
except MemoryError as exc:
    sys.stderr.write(f"out of memory: {exc}")
    sys.exit(3)
except Exception as exc:
    sys.stderr.write(str(exc))
    sys.exit(1)
"""


async def run_isolated_code(code: str, items: list[dict[str, Any]]) -> list[Any]:
    """Jalankan JS Code Node di subprocess terisolasi dengan QuickJS dan kembalikan list hasil JSON."""
    timeout_ms = env_int("CODE_TIMEOUT_MS", 1000)
    max_memory_mb = env_int("CODE_MAX_MEMORY_MB", 64)
    max_bytes = env_int("MAX_RESPONSE_BYTES", 5 * 1024 * 1024)

    items_json = json.dumps(items, separators=(",", ":"), ensure_ascii=False)
    payload_bytes = json.dumps(
        {
            "code": code,
            "itemsJson": items_json,
            "timeoutMs": timeout_ms,
            "maxMemoryMb": max_memory_mb,
        },
        ensure_ascii=False,
    ).encode("utf-8")

    if len(payload_bytes) > max_bytes:
        raise PayloadTooLargeError("input Code Node", max_bytes)

    proc = await asyncio.create_subprocess_exec(
        sys.executable,
        "-c",
        _BOOTSTRAP,
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        env={},
    )

    assert proc.stdin is not None and proc.stdout is not None and proc.stderr is not None
    proc.stdin.write(payload_bytes)
    await proc.stdin.drain()
    proc.stdin.close()

    async def _read_stdout_limited() -> bytes:
        assert proc.stdout is not None
        chunks: list[bytes] = []
        total = 0
        while True:
            chunk = await proc.stdout.read(65_536)
            if not chunk:
                break
            total += len(chunk)
            if total > max_bytes:
                proc.kill()
                raise PayloadTooLargeError("output Code Node", max_bytes)
            chunks.append(chunk)
        return b"".join(chunks)

    async def _collect() -> tuple[bytes, bytes, int]:
        out_task = asyncio.create_task(_read_stdout_limited())
        err_task = asyncio.create_task(proc.stderr.read(16_384))  # type: ignore[union-attr]
        try:
            out_bytes, err_bytes = await asyncio.gather(out_task, err_task)
            rc = await proc.wait()
            return out_bytes, err_bytes, rc
        except BaseException:
            out_task.cancel()
            err_task.cancel()
            raise

    try:
        out_bytes, err_bytes, exit_code = await asyncio.wait_for(_collect(), timeout=(timeout_ms + 500) / 1000.0)
    except TimeoutError as exc:
        try:
            proc.kill()
            await proc.wait()
        except ProcessLookupError:
            pass
        raise RuntimeError(f"Code Node melewati batas waktu {timeout_ms} ms (timed out)") from exc

    stderr_text = err_bytes.decode("utf-8", errors="replace").strip()
    if exit_code != 0:
        if "interrupted" in stderr_text.lower() or "time" in stderr_text.lower() and "limit" in stderr_text.lower():
            raise RuntimeError(f"Code Node melewati batas waktu {timeout_ms} ms (timed out)")
        if (
            exit_code == 3
            or "out of memory" in stderr_text.lower()
            or "memory" in stderr_text.lower()
            or exit_code < 0
        ):
            raise RuntimeError(
                f"Code Node dihentikan (batas memori {max_memory_mb} MB terlampaui atau proses dimatikan)"
            )
        raise RuntimeError(stderr_text or f"Code Node gagal dengan kode {exit_code}")

    try:
        parsed = json.loads(out_bytes.decode("utf-8"))
    except json.JSONDecodeError as exc:
        raise RuntimeError("output Code Node bukan JSON valid") from exc

    if not isinstance(parsed, list):
        raise RuntimeError("code harus me-return array objek")
    return parsed
