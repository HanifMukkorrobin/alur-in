"""Expression resolver {{ json.* }}, adapter Provider LLM, batas waktu, & runner setiap Node."""

from __future__ import annotations

import asyncio
import json
import os
import re
from collections.abc import Awaitable, Callable
from typing import Any, Literal, Protocol
from urllib.parse import urlencode, urlsplit, urlunsplit

import httpx
import httpx2
from anthropic import AsyncAnthropic
from anthropic import DefaultAsyncHttpxClient as AnthropicHttpClient
from jsonschema import ValidationError as JsonSchemaValidationError
from jsonschema import exceptions as js_exceptions
from jsonschema.validators import validator_for
from openai import AsyncOpenAI
from openai import DefaultAsyncHttpxClient as OpenAIHttpClient

from alur_engine.code_runner import run_isolated_code
from alur_engine.net import PayloadTooLargeError, SafeSdkAsyncTransport, assert_safe_url, env_int, safe_request
from alur_engine.schema import KNOWN_PROVIDERS

Item = dict[str, Any]
Outputs = dict[str, list[Item]]
GetCredential = Callable[[str], str]


class RunContext(Protocol):
    async def run_sub_workflow(
        self, workflow_id: str, items: list[Item], item_index: int | None = None
    ) -> dict[str, Any]: ...

    async def knowledge_search(self, collection: str, query: str, top_k: int) -> dict[str, Any]: ...
    async def knowledge_upsert(self, collection: str, doc_id: str, content: str) -> dict[str, Any]: ...
    async def knowledge_delete(self, collection: str, doc_id: str) -> dict[str, Any]: ...

DEFAULT_MAX_RESPONSE_BYTES = 5 * 1024 * 1024
HTTP_TIMEOUT = ("HTTP_TIMEOUT_MS", 30_000)
LLM_TIMEOUT = ("LLM_TIMEOUT_MS", 120_000)

_SSRF_OR_LIMIT_RE = re.compile(
    r"skema URL|kredensial|metadata|terlarang|admin internal|jaringan privat|melebihi batas",
    re.IGNORECASE,
)

# ---------- Expression ----------

# Hanya {{ json }} atau {{ json.<path> }} yang dievaluasi; teks {{ ... }} lain dibiarkan utuh.
_EXPR_RE = re.compile(r"\{\{\s*(json(?:\.[\w-]+)*)\s*\}\}")
_WHOLE_RE = re.compile(r"^\{\{\s*(json(?:\.[\w-]+)*)\s*\}\}$")
_UNSET = object()


def _lookup(path: str, item: Item) -> Any:
    parts = path.split(".")
    if parts[0] != "json":
        return _UNSET
    val: Any = item
    for key in parts[1:]:
        if isinstance(val, dict):
            if key not in val:
                return _UNSET
            val = val[key]
        elif isinstance(val, list) and key.isdigit():
            idx = int(key)
            if idx < 0 or idx >= len(val):
                return _UNSET
            val = val[idx]
        else:
            return _UNSET
    return val


def to_str(v: Any) -> str:
    """Konversi nilai ke string sesuai semantik JS/SPEC (null/None -> "", bool -> true/false, lainnya compact JSON)."""
    if v is None or v is _UNSET:
        return ""
    if isinstance(v, str):
        return v
    if isinstance(v, bool):
        return "true" if v else "false"
    return json.dumps(v, separators=(",", ":"), ensure_ascii=False)


def resolve(value: Any, item: Item) -> Any:
    """
    Isi Expression {{ json.path }} dari Item saat ini secara rekursif ke dict dan list.
    String yang seluruhnya satu Expression mengembalikan nilai mentah (None jika path tidak ada).
    """
    if isinstance(value, str):
        whole = _WHOLE_RE.match(value)
        if whole:
            found = _lookup(whole.group(1), item)
            return None if found is _UNSET else found
        return _EXPR_RE.sub(lambda m: to_str(_lookup(m.group(1), item)), value)
    if isinstance(value, list):
        return [resolve(v, item) for v in value]
    if isinstance(value, dict):
        return {k: resolve(v, item) for k, v in value.items()}
    return value


# ---------- Batas Waktu ----------


async def with_timeout[T](env_name: str, fallback_ms: int, what: str, coro: Awaitable[T]) -> T:
    ms = env_int(env_name, fallback_ms)
    try:
        return await asyncio.wait_for(coro, timeout=ms / 1000.0)
    except TimeoutError as exc:
        raise TimeoutError(f"{what} melewati batas waktu {ms} ms") from exc


# ---------- Credential & Provider ----------


def _auth_header(get_cred: GetCredential, name: str, header: str | None = None) -> tuple[dict[str, str], list[str]]:
    secret = get_cred(name)
    if header:
        return {header: secret}, [header]
    return {"authorization": f"Bearer {secret}"}, ["authorization"]


class ModelTurnResult:
    """Hasil satu giliran pemanggilan model bahasa (dipakai oleh LLM Node & Agent Node)."""

    def __init__(
        self,
        *,
        text: str | None = None,
        output: Any = None,
        tool_calls: list[dict[str, Any]] | None = None,
        finish_reason: Literal["stop", "tool-calls", "other"] = "stop",
        input_tokens: int = 0,
        output_tokens: int = 0,
    ) -> None:
        self.text = text
        self.output = output
        self.tool_calls = tool_calls or []
        self.finish_reason = finish_reason
        self.input_tokens = input_tokens
        self.output_tokens = output_tokens


class LanguageModel(Protocol):
    async def generate(
        self,
        *,
        messages: list[dict[str, Any]],
        system: str | None = None,
        output_mode: Literal["text", "json"] = "text",
        json_schema: dict[str, Any] | None = None,
        tools: list[dict[str, Any]] | None = None,
        max_retries: int | None = None,
        reasoning: str | None = None,
    ) -> ModelTurnResult: ...


def _to_openai_messages(messages: list[dict[str, Any]], system: str | None) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    if system:
        out.append({"role": "system", "content": system})
    for m in messages:
        role = m["role"]
        if role in ("user", "assistant"):
            msg: dict[str, Any] = {"role": role}
            if m.get("content") is not None:
                msg["content"] = m["content"]
            if m.get("tool_calls"):
                msg["tool_calls"] = [
                    {
                        "id": tc["id"],
                        "type": "function",
                        "function": {
                            "name": tc["name"],
                            "arguments": json.dumps(tc["args"], ensure_ascii=False),
                        },
                    }
                    for tc in m["tool_calls"]
                ]
            out.append(msg)
        elif role == "tool":
            out.append(
                {
                    "role": "tool",
                    "tool_call_id": m["tool_call_id"],
                    "content": m["content"] if isinstance(m["content"], str) else json.dumps(m["content"], ensure_ascii=False),
                }
            )
    return out


_THINK_BLOCK_RE = re.compile(r"<think>.*?</think>", re.IGNORECASE | re.DOTALL)
_CODE_FENCE_RE = re.compile(r"^```(?:json)?\s*\n?(.*?)\n?\s*```$", re.IGNORECASE | re.DOTALL)


def _extract_json_text(raw: str) -> str:
    """Bersihkan tag <think>...</think> serta markdown code fence sebelum json.loads()."""
    cleaned = _THINK_BLOCK_RE.sub("", raw).strip()
    fence = _CODE_FENCE_RE.match(cleaned)
    if fence:
        cleaned = fence.group(1).strip()
    return cleaned


def _map_openai_reasoning(reasoning: str | None) -> dict[str, Any]:
    if not reasoning or reasoning == "provider-default":
        return {}
    if reasoning in ("none", "minimal", "low", "medium", "high", "xhigh", "max"):
        return {"extra_body": {"reasoning_effort": reasoning}}
    return {}


class OpenAICompatibleModel:
    """Adapter tipis SDK OpenAI untuk `openai`, `ollama`, dan `custom-url` di atas SafeAsyncTransport."""

    def __init__(
        self,
        *,
        model: str,
        api_key: str | None,
        base_url: str | None = None,
        force_stream_false: bool = False,
        strip_auth_if_no_key: bool = False,
    ) -> None:
        self._model = model
        self._api_key = api_key
        self._base_url = base_url
        self._force_stream_false = force_stream_false
        self._strip_auth_if_no_key = strip_auth_if_no_key

    async def generate(
        self,
        *,
        messages: list[dict[str, Any]],
        system: str | None = None,
        output_mode: Literal["text", "json"] = "text",
        json_schema: dict[str, Any] | None = None,
        tools: list[dict[str, Any]] | None = None,
        max_retries: int | None = None,
        reasoning: str | None = None,
    ) -> ModelTurnResult:
        headers: dict[str, str] = {}
        async with OpenAIHttpClient(transport=SafeSdkAsyncTransport()) as http_client:
            client_kwargs: dict[str, Any] = {
                "api_key": self._api_key or "unused",
                "http_client": http_client,
                "max_retries": max_retries if max_retries is not None else 2,
            }
            if self._base_url:
                client_kwargs["base_url"] = self._base_url
            if self._strip_auth_if_no_key and not self._api_key:
                # Hapus header Authorization dummy bila endpoint custom-url tanpa credential.
                async def _drop_auth(req: httpx2.Request) -> None:
                    req.headers.pop("authorization", None)

                http_client.event_hooks["request"].append(_drop_auth)

            client = AsyncOpenAI(**client_kwargs)
            req_kwargs: dict[str, Any] = {
                "model": self._model,
                "messages": _to_openai_messages(messages, system),
            }
            if headers:
                req_kwargs["extra_headers"] = headers
            if self._force_stream_false:
                req_kwargs["stream"] = False
            if output_mode == "json" and json_schema is not None:
                req_kwargs["response_format"] = {
                    "type": "json_schema",
                    "json_schema": {"name": "alur_output", "schema": json_schema, "strict": False},
                }
            if tools:
                req_kwargs["tools"] = [
                    {
                        "type": "function",
                        "function": {
                            "name": t["name"],
                            "description": t["description"],
                            "parameters": t["inputSchema"],
                        },
                    }
                    for t in tools
                ]
            req_kwargs.update(_map_openai_reasoning(reasoning))

            resp = await client.chat.completions.create(**req_kwargs)
            choice = resp.choices[0]
            msg = choice.message
            tool_calls_out: list[dict[str, Any]] = []
            if msg.tool_calls:
                for tc in msg.tool_calls:
                    raw_args = tc.function.arguments or "{}"
                    try:
                        parsed_args = json.loads(raw_args)
                        if not isinstance(parsed_args, dict):
                            parsed_args = {}
                    except json.JSONDecodeError:
                        parsed_args = {}
                    tool_calls_out.append({"id": tc.id, "name": tc.function.name, "args": parsed_args})

            finish_reason: Literal["stop", "tool-calls", "other"] = (
                "tool-calls" if tool_calls_out or choice.finish_reason == "tool_calls" else "stop"
            )
            text = msg.content
            output_val: Any = None
            if output_mode == "json" and finish_reason != "tool-calls":
                cleaned_text = _extract_json_text(text or "")
                if not cleaned_text:
                    raise ValueError("model mengembalikan output kosong untuk mode json")
                try:
                    output_val = json.loads(cleaned_text)
                except json.JSONDecodeError as exc:
                    raise ValueError(f"output model bukan JSON valid: {exc}") from exc

            in_tok = int(getattr(resp.usage, "prompt_tokens", 0) or 0) if resp.usage else 0
            out_tok = int(getattr(resp.usage, "completion_tokens", 0) or 0) if resp.usage else 0
            return ModelTurnResult(
                text=text,
                output=output_val,
                tool_calls=tool_calls_out,
                finish_reason=finish_reason,
                input_tokens=in_tok,
                output_tokens=out_tok,
            )


class AnthropicModel:
    """Adapter tipis SDK Anthropic di atas SafeAsyncTransport."""

    def __init__(self, *, model: str, api_key: str) -> None:
        self._model = model
        self._api_key = api_key

    async def generate(
        self,
        *,
        messages: list[dict[str, Any]],
        system: str | None = None,
        output_mode: Literal["text", "json"] = "text",
        json_schema: dict[str, Any] | None = None,
        tools: list[dict[str, Any]] | None = None,
        max_retries: int | None = None,
        reasoning: str | None = None,
    ) -> ModelTurnResult:
        async with AnthropicHttpClient(transport=SafeSdkAsyncTransport()) as http_client:
            client = AsyncAnthropic(
                api_key=self._api_key,
                http_client=http_client,
                max_retries=max_retries if max_retries is not None else 2,
            )
            anth_messages: list[dict[str, Any]] = []
            for m in messages:
                role = m["role"]
                if role == "user":
                    anth_messages.append({"role": "user", "content": m.get("content", "")})
                elif role == "assistant":
                    blocks: list[dict[str, Any]] = []
                    if m.get("content"):
                        blocks.append({"type": "text", "text": m["content"]})
                    for tc in m.get("tool_calls", []):
                        blocks.append({"type": "tool_use", "id": tc["id"], "name": tc["name"], "input": tc["args"]})
                    anth_messages.append({"role": "assistant", "content": blocks or ""})
                elif role == "tool":
                    anth_messages.append(
                        {
                            "role": "user",
                            "content": [
                                {
                                    "type": "tool_result",
                                    "tool_use_id": m["tool_call_id"],
                                    "content": (
                                        m["content"]
                                        if isinstance(m["content"], str)
                                        else json.dumps(m["content"], ensure_ascii=False)
                                    ),
                                }
                            ],
                        }
                    )

            req_kwargs: dict[str, Any] = {
                "model": self._model,
                "max_tokens": 4096,
                "messages": anth_messages,
            }
            eff_system = system or ""
            if output_mode == "json" and json_schema is not None:
                schema_hint = (
                    "Balas HANYA dengan satu objek JSON valid tanpa markdown/teks lain sesuai JSON Schema berikut:\n"
                    + json.dumps(json_schema, ensure_ascii=False)
                )
                eff_system = f"{eff_system}\n\n{schema_hint}" if eff_system else schema_hint
            if eff_system:
                req_kwargs["system"] = eff_system
            if tools:
                req_kwargs["tools"] = [
                    {
                        "name": t["name"],
                        "description": t["description"],
                        "input_schema": t["inputSchema"],
                    }
                    for t in tools
                ]
            if reasoning in ("low", "medium", "high", "xhigh", "max"):
                budget_map = {"low": 1024, "medium": 2048, "high": 4096, "xhigh": 8192, "max": 8192}
                req_kwargs["thinking"] = {"type": "enabled", "budget_tokens": budget_map[reasoning]}

            resp = await client.messages.create(**req_kwargs)
            text_parts: list[str] = []
            tool_calls_out: list[dict[str, Any]] = []
            for block in resp.content:
                btype = getattr(block, "type", None)
                if btype == "text":
                    text_parts.append(getattr(block, "text", ""))
                elif btype == "tool_use":
                    tool_calls_out.append(
                        {
                            "id": getattr(block, "id", ""),
                            "name": getattr(block, "name", ""),
                            "args": getattr(block, "input", {}) or {},
                        }
                    )

            finish_reason: Literal["stop", "tool-calls", "other"] = (
                "tool-calls" if tool_calls_out or resp.stop_reason == "tool_use" else "stop"
            )
            full_text = "".join(text_parts)
            output_val: Any = None
            if output_mode == "json" and finish_reason != "tool-calls":
                cleaned_text = _extract_json_text(full_text)
                if not cleaned_text:
                    raise ValueError("model mengembalikan output kosong untuk mode json")
                try:
                    output_val = json.loads(cleaned_text)
                except json.JSONDecodeError as exc:
                    raise ValueError(f"output model bukan JSON valid: {exc}") from exc

            in_tok = int(getattr(resp.usage, "input_tokens", 0) or 0) if resp.usage else 0
            out_tok = int(getattr(resp.usage, "output_tokens", 0) or 0) if resp.usage else 0
            return ModelTurnResult(
                text=full_text,
                output=output_val,
                tool_calls=tool_calls_out,
                finish_reason=finish_reason,
                input_tokens=in_tok,
                output_tokens=out_tok,
            )


ProviderFactory = Callable[[str, str | None, str | None], LanguageModel]


class _ProviderRegistry(dict[str, ProviderFactory]):
    """Menjaga agar penambahan/penghapusan provider (mis. mock saat test) otomatis sinkron ke KNOWN_PROVIDERS."""

    def __setitem__(self, key: str, value: ProviderFactory) -> None:
        KNOWN_PROVIDERS.add(key)
        super().__setitem__(key, value)

    def __delitem__(self, key: str) -> None:
        KNOWN_PROVIDERS.discard(key)
        super().__delitem__(key)

    def pop(self, key: str, *args: Any) -> Any:
        KNOWN_PROVIDERS.discard(key)
        return super().pop(key, *args)


def _make_openai(model: str, api_key: str | None, _base_url: str | None) -> LanguageModel:
    if not api_key:
        raise ValueError('provider "openai" butuh params.credential')
    return OpenAICompatibleModel(
        model=model,
        api_key=api_key,
        base_url=os.environ.get("OPENAI_BASE_URL") or None,
    )


def _make_anthropic(model: str, api_key: str | None, _base_url: str | None) -> LanguageModel:
    if not api_key:
        raise ValueError('provider "anthropic" butuh params.credential')
    return AnthropicModel(model=model, api_key=api_key)


def _make_ollama(model: str, _api_key: str | None, _base_url: str | None) -> LanguageModel:
    return OpenAICompatibleModel(
        model=model,
        api_key=None,
        base_url=os.environ.get("OLLAMA_BASE_URL") or "http://localhost:11434/v1",
        force_stream_false=True,
        strip_auth_if_no_key=True,
    )


def _make_custom_url(model: str, api_key: str | None, base_url: str | None) -> LanguageModel:
    if not base_url:
        raise ValueError('provider "custom-url" butuh params.baseUrl')
    return OpenAICompatibleModel(
        model=model,
        api_key=api_key,
        base_url=base_url,
        force_stream_false=True,
        strip_auth_if_no_key=True,
    )


providers: _ProviderRegistry = _ProviderRegistry(
    {
        "openai": _make_openai,
        "anthropic": _make_anthropic,
        "ollama": _make_ollama,
        "custom-url": _make_custom_url,
    }
)


async def _language_model(params: dict[str, Any], get_cred: GetCredential) -> LanguageModel:
    prov = params["provider"]
    make = providers.get(prov)
    if make is None:
        avail = ", ".join(providers.keys())
        raise ValueError(f'provider "{prov}" tidak dikenal (tersedia: {avail})')
    base_url = params.get("baseUrl")
    if prov == "custom-url" and base_url:
        await assert_safe_url(base_url)
    cred_name = params.get("credential")
    api_key = get_cred(cred_name) if cred_name else None
    return make(params["model"], api_key, base_url)


def _track_usage(meta: dict[str, Any]) -> Callable[[int, int], None]:
    usage = {"inputTokens": 0, "outputTokens": 0}
    meta["usage"] = usage

    def add(in_tok: int, out_tok: int) -> None:
        usage["inputTokens"] += in_tok
        usage["outputTokens"] += out_tok

    return add


def _json_checker(schema: Any) -> Callable[[Any], None]:
    if not isinstance(schema, dict):
        raise ValueError("schema tidak didukung untuk validasi hasil json: schema harus objek")
    try:
        cls = validator_for(schema)
        cls.check_schema(schema)
        validator = cls(schema)
    except js_exceptions.SchemaError as exc:
        raise ValueError(f"schema tidak didukung untuk validasi hasil json: {exc.message}") from exc

    def check(value: Any) -> None:
        try:
            validator.validate(value)
        except JsonSchemaValidationError as exc:
            path = ".".join(str(p) for p in exc.path) if exc.path else "(root)"
            raise ValueError(f"hasil json tidak sesuai schema: {path}: {exc.message}") from exc

    return check


def _append_query_params(raw_url: str, params_map: dict[str, Any]) -> str:
    if not params_map:
        return raw_url
    split = urlsplit(raw_url)
    pairs: list[tuple[str, str]] = []
    if split.query:
        from urllib.parse import parse_qsl

        pairs.extend(parse_qsl(split.query, keep_blank_values=True))
    # Timpa atau tambahkan param baru seperti URLSearchParams.set().
    for k, v in params_map.items():
        if v is None:
            continue
        pairs = [(pk, pv) for (pk, pv) in pairs if pk != k]
        pairs.append((k, to_str(v)))
    new_query = urlencode(pairs)
    return urlunsplit((split.scheme, split.netloc, split.path, new_query, split.fragment))


async def _call_tool(
    tool_def: dict[str, Any], args: dict[str, Any], item: Item, get_cred: GetCredential
) -> dict[str, Any]:
    """Panggil endpoint Tool HTTP. Error jaringan/HTTP/SSRF dikembalikan ke model, bukan dilempar."""
    try:
        raw_url = to_str(resolve(tool_def["url"], item))
        split = urlsplit(raw_url)
        if not split.scheme or not split.netloc:
            raise ValueError(f'URL tool "{tool_def["name"]}" tidak valid: {raw_url}')

        headers: dict[str, str] = {}
        sensitive: list[str] = []
        if tool_def.get("credential"):
            auth_h, sens = _auth_header(get_cred, tool_def["credential"], tool_def.get("credentialHeader"))
            headers.update(auth_h)
            sensitive.extend(sens)

        method = tool_def.get("method", "POST").upper()
        body_bytes: bytes | None = None
        if method == "GET":
            raw_url = _append_query_params(raw_url, args)
        else:
            body_bytes = json.dumps(args, ensure_ascii=False).encode("utf-8")
            headers["content-type"] = "application/json"

        max_bytes = env_int("MAX_RESPONSE_BYTES", DEFAULT_MAX_RESPONSE_BYTES)
        status, res_headers, text = await with_timeout(
            *HTTP_TIMEOUT,
            f'tool "{tool_def["name"]}"',
            safe_request(
                method,
                raw_url,
                headers=headers,
                content=body_bytes,
                timeout=env_int(*HTTP_TIMEOUT) / 1000.0,
                sensitive_headers=sensitive,
                max_response_bytes=max_bytes,
            ),
        )
        data: Any = text
        ct = res_headers.get("content-type", "").lower()
        if "json" in ct and text:
            try:
                data = json.loads(text)
            except json.JSONDecodeError:
                data = text
        return {
            "status": status,
            "response": {"error": f"HTTP {status}", "body": data} if status >= 400 else data,
        }
    except Exception as exc:
        return {"status": 0, "response": {"error": str(exc)}}


# ---------- Helpers Kondisi & Item ----------


def _to_finite_number(v: Any) -> float | None:
    if v is None or isinstance(v, (bool, dict, list)):
        return None
    if isinstance(v, str) and v.strip() == "":
        return None
    try:
        n = float(v)
    except (TypeError, ValueError):
        return None
    import math

    return n if math.isfinite(n) else None


def _is_equal_value(a: Any, b: Any) -> bool:
    if a is None or b is None:
        return a is None and b is None
    return to_str(a) == to_str(b)


def _to_item(v: Any) -> Item:
    return v if isinstance(v, dict) else {"value": v}


# ---------- Node Runners ----------


async def _run_passthrough(
    _params: dict[str, Any], items: list[Item], _meta: dict[str, Any], _cred: GetCredential, _ctx: RunContext | None = None
) -> Outputs:
    return {"main": items}


async def _run_result(
    _params: dict[str, Any], _items: list[Item], _meta: dict[str, Any], _cred: GetCredential, _ctx: RunContext | None = None
) -> Outputs:
    return {}


async def _run_http_request(
    params: dict[str, Any],
    items: list[Item],
    _meta: dict[str, Any],
    get_cred: GetCredential,
    _ctx: RunContext | None = None,
) -> Outputs:
    out: list[Item] = []
    max_bytes = env_int("MAX_RESPONSE_BYTES", DEFAULT_MAX_RESPONSE_BYTES)
    method = params.get("method", "GET").upper()
    retry = params.get("retry")

    for item in items:
        raw_url = to_str(resolve(params["url"], item))
        resolved_headers = resolve(params["headers"], item) if params.get("headers") is not None else None
        resolved_body = resolve(params["body"], item) if "body" in params else _UNSET
        resolved_query = resolve(params["query"], item) if params.get("query") is not None else None

        req_headers = httpx.Headers()
        if isinstance(resolved_headers, dict):
            for k, v in resolved_headers.items():
                if v is not None:
                    req_headers[k] = to_str(v)

        sensitive: list[str] = []
        if params.get("credential"):
            auth_h, sens = _auth_header(get_cred, params["credential"], params.get("credentialHeader"))
            for k, v in auth_h.items():
                req_headers[k] = v
            sensitive.extend(sens)

        body_bytes: bytes | None = None
        if resolved_body is not _UNSET:
            if isinstance(resolved_body, str):
                body_bytes = resolved_body.encode("utf-8")
            else:
                body_bytes = json.dumps(resolved_body, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
                if "content-type" not in req_headers:
                    req_headers["content-type"] = "application/json"

        final_url = _append_query_params(raw_url, resolved_query if isinstance(resolved_query, dict) else {})
        split = urlsplit(final_url)
        if not split.scheme:
            raise ValueError(f'URL tidak valid: "{final_url}"')

        tries = 0
        while True:
            tries += 1
            again = True
            err_obj: Exception
            try:
                status, res_headers, text = await with_timeout(
                    *HTTP_TIMEOUT,
                    f"HTTP {method} {raw_url}",
                    safe_request(
                        method,
                        final_url,
                        headers=req_headers,
                        content=body_bytes,
                        timeout=env_int(*HTTP_TIMEOUT) / 1000.0,
                        sensitive_headers=sensitive,
                        max_response_bytes=max_bytes,
                    ),
                )
                if status < 400:
                    break
                err_obj = RuntimeError(f"HTTP {status} dari {raw_url}: {text[:200]}")
                again = status == 429 or status >= 500
            except Exception as exc:
                err_obj = exc
                if isinstance(exc, PayloadTooLargeError) or _SSRF_OR_LIMIT_RE.search(str(exc)):
                    again = False

            if not retry or not again or tries > retry["count"]:
                if retry:
                    raise RuntimeError(f"{err_obj} (gagal setelah {tries} percobaan)") from err_obj
                raise err_obj
            await asyncio.sleep(retry.get("delayMs", 1000) / 1000.0)

        is_json = "json" in res_headers.get("content-type", "").lower()
        data: Any = text
        if is_json and text:
            try:
                data = json.loads(text)
            except json.JSONDecodeError as exc:
                raise RuntimeError(f"respons dari {raw_url} ber-header JSON tetapi isinya bukan JSON valid") from exc

        response_obj = {
            "status": status,
            "headers": {k.lower(): v for k, v in res_headers.items()},
            "body": data,
        }
        field_name = params.get("field")
        if field_name:
            out.append({**item, field_name: response_obj})
        elif isinstance(data, list):
            out.extend(_to_item(x) for x in data)
        else:
            out.append(response_obj)

    return {"main": out}


async def _run_if(
    params: dict[str, Any], items: list[Item], _meta: dict[str, Any], _cred: GetCredential, _ctx: RunContext | None = None
) -> Outputs:
    out: Outputs = {"true": [], "false": []}
    op = params["operator"]
    for item in items:
        left = resolve(params["left"], item)
        right = resolve(params.get("right"), item)
        passed = False
        if op == "equals":
            passed = _is_equal_value(left, right)
        elif op == "notEquals":
            passed = not _is_equal_value(left, right)
        elif op == "contains":
            if isinstance(left, list):
                passed = any(_is_equal_value(v, right) for v in left)
            else:
                passed = left is not None and right is not None and to_str(right) in to_str(left)
        elif op == "gt":
            a = _to_finite_number(left)
            b = _to_finite_number(right)
            passed = a is not None and b is not None and a > b
        elif op == "lt":
            a = _to_finite_number(left)
            b = _to_finite_number(right)
            passed = a is not None and b is not None and a < b
        elif op == "exists":
            passed = left is not None and left != ""
        out["true" if passed else "false"].append(item)
    return out


async def _run_code(
    params: dict[str, Any], items: list[Item], _meta: dict[str, Any], _cred: GetCredential, _ctx: RunContext | None = None
) -> Outputs:
    result = await run_isolated_code(params["code"], items)
    return {"main": [_to_item(x) for x in result]}


async def _run_llm(
    params: dict[str, Any], items: list[Item], meta: dict[str, Any], get_cred: GetCredential, _ctx: RunContext | None = None
) -> Outputs:
    model = await _language_model(params, get_cred)
    add_usage = _track_usage(meta)
    output_mode: Literal["text", "json"] = params.get("output", "text")
    checker = _json_checker(params.get("schema")) if output_mode == "json" else None
    out: list[Item] = []

    for item in items:
        prompt_text = to_str(resolve(params["prompt"], item))
        system_text = to_str(resolve(params["system"], item)) if params.get("system") is not None else None
        res = await with_timeout(
            *LLM_TIMEOUT,
            "LLM",
            model.generate(
                messages=[{"role": "user", "content": prompt_text}],
                system=system_text,
                output_mode=output_mode,
                json_schema=params.get("schema"),
                max_retries=params.get("maxRetries"),
                reasoning=params.get("reasoning"),
            ),
        )
        add_usage(res.input_tokens, res.output_tokens)
        val = res.output if output_mode == "json" else (res.text or "")
        if checker is not None:
            checker(val)
        out.append({**item, params.get("field", "llm"): val})

    return {"main": out}


async def _run_knowledge(
    params: dict[str, Any],
    items: list[Item],
    _meta: dict[str, Any],
    _cred: GetCredential,
    ctx: RunContext | None = None,
) -> Outputs:
    if ctx is None:
        raise RuntimeError("konteks knowledge tidak tersedia")
    op = params.get("operation", "search")
    field = params.get("field", "knowledge")
    top_k = int(params.get("topK", 5))
    out: list[Item] = []
    for item in items:
        collection = to_str(resolve(params["collection"], item)).strip()
        if not collection:
            raise ValueError("params.collection tidak boleh kosong")
        if op == "search":
            query = to_str(resolve(params.get("query") or "", item))
            result = await ctx.knowledge_search(collection, query, top_k)
        elif op == "upsert":
            doc_id = to_str(resolve(params.get("docId") or "", item)).strip()
            content = to_str(resolve(params.get("content") or "", item))
            result = await ctx.knowledge_upsert(collection, doc_id, content)
        else:
            doc_id = to_str(resolve(params.get("docId") or "", item)).strip()
            result = await ctx.knowledge_delete(collection, doc_id)
        out.append({**item, field: result})
    return {"main": out}


async def _run_agent(
    params: dict[str, Any], items: list[Item], meta: dict[str, Any], get_cred: GetCredential, ctx: RunContext | None = None
) -> Outputs:
    model = await _language_model(params, get_cred)
    tools_cfg: list[dict[str, Any]] = params.get("tools", [])
    # Cek semua credential Tool HTTP di depan sebelum memanggil model.
    for t in tools_cfg:
        if t.get("kind", "http") == "http" and t.get("credential"):
            get_cred(t["credential"])

    model_tools: list[dict[str, Any]] = [
        {
            **t,
            "inputSchema": {
                "type": "object",
                "properties": {"query": {"type": "string", "description": "Kata kunci atau pertanyaan pencarian"}},
                "required": ["query"],
            },
        }
        if t.get("kind") == "knowledge"
        else t
        for t in tools_cfg
    ]

    tool_calls_log: list[dict[str, Any]] = []
    meta["toolCalls"] = tool_calls_log
    add_usage = _track_usage(meta)
    output_mode: Literal["text", "json"] = params.get("output", "text")
    checker = _json_checker(params.get("schema")) if output_mode == "json" else None
    max_steps = int(params.get("maxSteps", 10))
    tools_by_name = {t["name"]: t for t in tools_cfg}
    out: list[Item] = []

    for index, item in enumerate(items):
        prompt_text = to_str(resolve(params["prompt"], item))
        system_text = to_str(resolve(params["system"], item)) if params.get("system") is not None else None
        final_val = await with_timeout(
            *LLM_TIMEOUT,
            "agent",
            _run_agent_item(
                model=model,
                prompt_text=prompt_text,
                system_text=system_text,
                output_mode=output_mode,
                schema=params.get("schema"),
                tools_cfg=model_tools,
                tools_by_name=tools_by_name,
                max_steps=max_steps,
                max_retries=params.get("maxRetries"),
                reasoning=params.get("reasoning"),
                item_index=index,
                item=item,
                get_cred=get_cred,
                ctx=ctx,
                add_usage=add_usage,
                tool_calls_log=tool_calls_log,
                checker=checker,
            ),
        )
        out.append({**item, params.get("field", "llm"): final_val})

    return {"main": out}


async def _run_agent_item(
    *,
    model: LanguageModel,
    prompt_text: str,
    system_text: str | None,
    output_mode: Literal["text", "json"],
    schema: dict[str, Any] | None,
    tools_cfg: list[dict[str, Any]],
    tools_by_name: dict[str, dict[str, Any]],
    max_steps: int,
    max_retries: int | None,
    reasoning: str | None,
    item_index: int,
    item: Item,
    get_cred: GetCredential,
    ctx: RunContext | None,
    add_usage: Callable[[int, int], None],
    tool_calls_log: list[dict[str, Any]],
    checker: Callable[[Any], None] | None,
) -> Any:
    messages: list[dict[str, Any]] = [{"role": "user", "content": prompt_text}]
    for step in range(max_steps):
        res = await model.generate(
            messages=messages,
            system=system_text,
            output_mode=output_mode,
            json_schema=schema,
            tools=tools_cfg if tools_cfg else None,
            max_retries=max_retries,
            reasoning=reasoning,
        )
        add_usage(res.input_tokens, res.output_tokens)
        if res.finish_reason == "tool-calls" or res.tool_calls:
            messages.append({"role": "assistant", "content": res.text, "tool_calls": res.tool_calls})
            for tc in res.tool_calls:
                t_def = tools_by_name.get(tc["name"])
                child_execution_id: str | None = None
                if t_def is None:
                    result = {"status": 0, "response": {"error": f'tool "{tc["name"]}" tidak ditemukan'}}
                elif t_def.get("kind", "http") == "knowledge":
                    try:
                        if ctx is None:
                            raise RuntimeError("konteks knowledge tidak tersedia")
                        args_obj = tc.get("args") or {}
                        query_val = to_str(args_obj.get("query") or "")
                        res_data = await ctx.knowledge_search(t_def["collection"], query_val, int(t_def.get("topK", 5)))
                        result = {"status": 200, "response": res_data}
                    except Exception as exc:
                        result = {"status": 0, "response": {"error": str(exc)}}
                elif t_def.get("kind", "http") == "workflow":
                    try:
                        if ctx is None:
                            raise RuntimeError("konteks sub-workflow tidak tersedia")
                        args_obj = tc.get("args") or {}
                        child = await ctx.run_sub_workflow(t_def["workflowId"], [_to_item(args_obj)], item_index)
                        child_execution_id = child["id"]
                        if child["status"] == "success":
                            out = child.get("output", [])
                            result = {"status": 200, "response": out[0] if len(out) == 1 else out}
                        elif child["status"] == "waiting":
                            result = {
                                "status": 409,
                                "response": {
                                    "error": f'workflow "{t_def["workflowId"]}" berhenti menunggu persetujuan',
                                    "childExecutionId": child["id"],
                                },
                            }
                        else:
                            result = {
                                "status": 0,
                                "response": {
                                    "error": child.get("error") or "sub-workflow gagal",
                                    "childExecutionId": child["id"],
                                },
                            }
                    except Exception as exc:
                        result = {"status": 0, "response": {"error": str(exc)}}
                else:
                    result = await _call_tool(t_def, tc.get("args") or {}, item, get_cred)
                entry: dict[str, Any] = {
                    "item": item_index,
                    "name": tc["name"],
                    "args": tc.get("args") or {},
                    "status": result["status"],
                    "response": result["response"],
                }
                if child_execution_id is not None:
                    entry["childExecutionId"] = child_execution_id
                tool_calls_log.append(entry)
                messages.append(
                    {
                        "role": "tool",
                        "tool_call_id": tc["id"],
                        "content": result["response"],
                    }
                )
            if step == max_steps - 1:
                raise RuntimeError(f"agent belum memberi jawaban akhir setelah {max_steps} langkah")
            continue

        val = res.output if output_mode == "json" else (res.text or "")
        if checker is not None:
            checker(val)
        return val

    raise RuntimeError(f"agent belum memberi jawaban akhir setelah {max_steps} langkah")


RunnerFn = Callable[
    [dict[str, Any], list[Item], dict[str, Any], GetCredential, RunContext | None],
    Awaitable[Outputs],
]

RUNNERS: dict[str, RunnerFn] = {
    "manualTrigger": _run_passthrough,
    "webhookTrigger": _run_passthrough,
    "scheduleTrigger": _run_passthrough,
    "result": _run_result,
    "httpRequest": _run_http_request,
    "if": _run_if,
    "merge": _run_passthrough,
    "code": _run_code,
    "llm": _run_llm,
    "agent": _run_agent,
    "knowledge": _run_knowledge,
}
