"""Schema workflow (Pydantic v2), validasi aturan graph DAG, dan topological sort Kahn."""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import UTC
from typing import Annotated, Any, Literal
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from croniter import croniter
from jsonschema import exceptions as js_exceptions
from jsonschema.validators import validator_for
from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Discriminator,
    Field,
    Tag,
)
from pydantic import (
    ValidationError as PydanticValidationError,
)
from pydantic.alias_generators import to_camel

# Pola identik dengan engine/src/schema.ts (ASCII huruf, angka, _, -).
ID_REGEX = r"^[A-Za-z0-9_-]+$"
TOOL_NAME_REGEX = r"^[a-zA-Z0-9_-]{1,64}$"

IdStr = Annotated[str, Field(pattern=ID_REGEX)]


def _validate_url(value: str) -> str:
    parsed = urlsplit(value)
    if not parsed.scheme or not parsed.netloc:
        raise ValueError("harus berupa URL yang valid")
    return value


UrlStr = Annotated[str, AfterValidator(_validate_url)]


class StrictModel(BaseModel):
    """Base model ketat: tolak property tak dikenal, tolak koersi tipe, alias camelCase."""

    model_config = ConfigDict(
        extra="forbid",
        strict=True,
        alias_generator=to_camel,
        populate_by_name=True,
    )


class Position(StrictModel):
    x: float
    y: float


class RunField(StrictModel):
    name: str = Field(min_length=1)
    label: str | None = None
    kind: Literal["text", "textarea"] = "text"


class ManualTriggerParams(StrictModel):
    fields: list[RunField] | None = None


class WebhookTriggerParams(StrictModel):
    secret: str | None = Field(default=None, min_length=1)


class ScheduleTriggerParams(StrictModel):
    cron: str = Field(min_length=1)
    timezone: str | None = Field(default=None, min_length=1)


class RetryParams(StrictModel):
    count: int = Field(ge=1, le=5)
    delay_ms: int = Field(default=1000, ge=0, le=60_000, alias="delayMs")


class HttpRequestParams(StrictModel):
    method: Literal["GET", "POST", "PUT", "PATCH", "DELETE"] = "GET"
    url: str = Field(min_length=1)
    headers: dict[str, str] | None = None
    body: Any = None
    query: dict[str, Any] | None = None
    field: str | None = Field(default=None, min_length=1)
    credential: str | None = Field(default=None, min_length=1)
    credential_header: str | None = Field(default=None, min_length=1, alias="credentialHeader")
    retry: RetryParams | None = None


class IfParams(StrictModel):
    left: str
    operator: Literal["equals", "notEquals", "contains", "gt", "lt", "exists"]
    right: Any = None


class EmptyParams(StrictModel):
    pass


class CodeParams(StrictModel):
    code: str


ReasoningLevel = Literal["provider-default", "none", "minimal", "low", "medium", "high", "xhigh", "max"]


class LlmParams(StrictModel):
    provider: str = Field(min_length=1)
    base_url: UrlStr | None = Field(default=None, alias="baseUrl")
    model: str = Field(min_length=1)
    credential: str | None = Field(default=None, min_length=1)
    prompt: str
    system: str | None = None
    output: Literal["text", "json"] = "text"
    schema_: dict[str, Any] | None = Field(default=None, alias="schema")
    field: str = Field(default="llm", min_length=1)
    max_retries: int | None = Field(default=None, ge=0, le=5, alias="maxRetries")
    reasoning: ReasoningLevel | None = None


def _tool_kind(v: Any) -> str:
    if isinstance(v, dict):
        kind = v.get("kind", "http")
        return kind if isinstance(kind, str) else ""
    return str(getattr(v, "kind", "http"))


class HttpToolDef(StrictModel):
    kind: Literal["http"] = "http"
    name: str = Field(pattern=TOOL_NAME_REGEX)
    description: str
    input_schema: dict[str, Any] = Field(
        default_factory=lambda: {"type": "object", "properties": {}},
        alias="inputSchema",
    )
    method: Literal["GET", "POST", "PUT", "PATCH", "DELETE"] = "POST"
    url: str = Field(min_length=1)
    credential: str | None = Field(default=None, min_length=1)
    credential_header: str | None = Field(default=None, min_length=1, alias="credentialHeader")


class WorkflowToolDef(StrictModel):
    kind: Literal["workflow"]
    name: str = Field(pattern=TOOL_NAME_REGEX)
    description: str
    input_schema: dict[str, Any] = Field(
        default_factory=lambda: {"type": "object", "properties": {}},
        alias="inputSchema",
    )
    workflow_id: IdStr = Field(alias="workflowId")


class KnowledgeToolDef(StrictModel):
    kind: Literal["knowledge"]
    name: str = Field(pattern=TOOL_NAME_REGEX)
    description: str
    collection: IdStr
    top_k: int = Field(default=5, ge=1, le=20, alias="topK")


ToolDef = Annotated[
    Annotated[HttpToolDef, Tag("http")] | Annotated[WorkflowToolDef, Tag("workflow")] | Annotated[KnowledgeToolDef, Tag("knowledge")],
    Discriminator(_tool_kind),
]


class AgentParams(LlmParams):
    max_steps: int = Field(default=10, ge=1, le=50, alias="maxSteps")
    tools: list[ToolDef] = Field(default_factory=list)


class ExecuteWorkflowParams(StrictModel):
    workflow_id: IdStr = Field(alias="workflowId")
    mode: Literal["batch", "perItem"] = "batch"
    field: str | None = Field(default=None, min_length=1)


class KnowledgeParams(StrictModel):
    operation: Literal["search", "upsert", "delete"] = "search"
    collection: str = Field(min_length=1)
    query: str | None = None
    top_k: int = Field(default=5, ge=1, le=20, alias="topK")
    doc_id: str | None = Field(default=None, alias="docId")
    content: str | None = None
    field: str = Field(default="knowledge", min_length=1)


class ApprovalParams(StrictModel):
    message: str | None = None


class ManualTriggerNode(StrictModel):
    id: IdStr
    type: Literal["manualTrigger"]
    params: ManualTriggerParams
    position: Position | None = None


class WebhookTriggerNode(StrictModel):
    id: IdStr
    type: Literal["webhookTrigger"]
    params: WebhookTriggerParams
    position: Position | None = None


class ScheduleTriggerNode(StrictModel):
    id: IdStr
    type: Literal["scheduleTrigger"]
    params: ScheduleTriggerParams
    position: Position | None = None


class HttpRequestNode(StrictModel):
    id: IdStr
    type: Literal["httpRequest"]
    params: HttpRequestParams
    position: Position | None = None


class IfNode(StrictModel):
    id: IdStr
    type: Literal["if"]
    params: IfParams
    position: Position | None = None


class MergeNode(StrictModel):
    id: IdStr
    type: Literal["merge"]
    params: EmptyParams
    position: Position | None = None


class CodeNode(StrictModel):
    id: IdStr
    type: Literal["code"]
    params: CodeParams
    position: Position | None = None


class LlmNode(StrictModel):
    id: IdStr
    type: Literal["llm"]
    params: LlmParams
    position: Position | None = None


class AgentNode(StrictModel):
    id: IdStr
    type: Literal["agent"]
    params: AgentParams
    position: Position | None = None


class ExecuteWorkflowNode(StrictModel):
    id: IdStr
    type: Literal["executeWorkflow"]
    params: ExecuteWorkflowParams
    position: Position | None = None


class KnowledgeNode(StrictModel):
    id: IdStr
    type: Literal["knowledge"]
    params: KnowledgeParams
    position: Position | None = None


class ApprovalNode(StrictModel):
    id: IdStr
    type: Literal["approval"]
    params: ApprovalParams
    position: Position | None = None


class ResultNode(StrictModel):
    id: IdStr
    type: Literal["result"]
    params: EmptyParams
    position: Position | None = None


WorkflowNode = Annotated[
    ManualTriggerNode
    | WebhookTriggerNode
    | ScheduleTriggerNode
    | HttpRequestNode
    | IfNode
    | MergeNode
    | CodeNode
    | LlmNode
    | AgentNode
    | ExecuteWorkflowNode
    | KnowledgeNode
    | ApprovalNode
    | ResultNode,
    Field(discriminator="type"),
]


class Connection(StrictModel):
    from_: IdStr = Field(alias="from")
    output: str = "main"
    to: IdStr


class Workflow(StrictModel):
    name: str
    nodes: list[WorkflowNode]
    connections: list[Connection]


NodeType = Literal[
    "manualTrigger",
    "webhookTrigger",
    "scheduleTrigger",
    "httpRequest",
    "if",
    "merge",
    "code",
    "llm",
    "agent",
    "executeWorkflow",
    "knowledge",
    "approval",
    "result",
]

TRIGGERS: tuple[NodeType, ...] = ("manualTrigger", "webhookTrigger", "scheduleTrigger")
KNOWN_PROVIDERS: set[str] = {"openai", "anthropic", "ollama", "custom-url"}
OUTPUTS: dict[str, list[str]] = {
    "manualTrigger": ["main"],
    "webhookTrigger": ["main"],
    "scheduleTrigger": ["main"],
    "httpRequest": ["main"],
    "if": ["true", "false"],
    "merge": ["main"],
    "code": ["main"],
    "llm": ["main"],
    "agent": ["main"],
    "executeWorkflow": ["main"],
    "knowledge": ["main"],
    "approval": ["approved", "rejected"],
    "result": [],
}


def dump_model(model: BaseModel) -> dict[str, Any]:
    """Serialisasi model ke dict camelCase: materialisasi default, namun buang field opsional yang tidak diset."""
    out: dict[str, Any] = {}
    for name, info in type(model).model_fields.items():
        key = info.alias or name
        val = getattr(model, name)
        # Field opsional bernilai None hanya disertakan bila memang dikirim eksplisit (mis. body: null / right: null).
        if val is None and name not in model.model_fields_set and info.default is None and info.default_factory is None:
            continue
        out[key] = _dump_value(val)
    return out


def _dump_value(val: Any) -> Any:
    if isinstance(val, BaseModel):
        return dump_model(val)
    if isinstance(val, list):
        return [_dump_value(item) for item in val]
    if isinstance(val, dict):
        return {k: _dump_value(v) for k, v in val.items()}
    return val


def validate_json_schema_obj(raw_schema: Any) -> None:
    """Pastikan objek schema merupakan JSON Schema Draft 2020-12 / Draft-07 yang valid."""
    if not isinstance(raw_schema, dict):
        raise ValueError("schema harus berupa objek JSON")
    cls = validator_for(raw_schema)
    cls.check_schema(raw_schema)


def validate_cron_and_tz(cron_expr: str, timezone: str | None) -> None:
    """Validasi ekspresi cron 5 atau 6 bagian (detik di awal seperti croner) serta timezone IANA."""
    parts = re.split(r"\s+", cron_expr.strip())
    if len(parts) not in (5, 6):
        raise ValueError(f"ekspresi cron harus 5 atau 6 bagian, ditemukan {len(parts)}")
    tz: ZoneInfo | None = None
    if timezone is not None:
        try:
            tz = ZoneInfo(timezone)
        except ZoneInfoNotFoundError as exc:
            raise ValueError(f'timezone "{timezone}" tidak dikenal') from exc
    from datetime import datetime

    base = datetime.now(tz or UTC)
    if not croniter.is_valid(cron_expr.strip(), second_at_beginning=(len(parts) == 6)):
        raise ValueError(f'ekspresi cron "{cron_expr}" tidak valid')
    # Uji instansiasi langsung untuk memastikan rentang angka & field valid.
    croniter(cron_expr.strip(), base, second_at_beginning=(len(parts) == 6))


@dataclass
class ValidationOk:
    ok: Literal[True]
    workflow: dict[str, Any]
    order: list[dict[str, Any]]


@dataclass
class ValidationErr:
    ok: Literal[False]
    errors: list[dict[str, Any]]


ValidationResult = ValidationOk | ValidationErr


def _format_pydantic_errors(exc: PydanticValidationError, raw_input: Any) -> list[dict[str, Any]]:
    raw_nodes = raw_input.get("nodes") if isinstance(raw_input, dict) else None
    errors: list[dict[str, Any]] = []
    for err in exc.errors():
        loc = list(err.get("loc", ()))
        path_str = ".".join(str(p) for p in loc) if loc else "(root)"
        entry: dict[str, Any] = {"message": f"{path_str}: {err.get('msg', 'tidak valid')}"}
        if len(loc) >= 2 and loc[0] == "nodes" and isinstance(loc[1], int) and isinstance(raw_nodes, list):
            idx = loc[1]
            if 0 <= idx < len(raw_nodes) and isinstance(raw_nodes[idx], dict):
                node_id = raw_nodes[idx].get("id")
                if isinstance(node_id, str):
                    entry["node"] = node_id
        elif len(loc) >= 2 and loc[0] == "connections" and isinstance(loc[1], int):
            entry["connection"] = loc[1]
        errors.append(entry)
    return errors


def validate(raw_input: Any) -> ValidationResult:
    """Validasi schema + aturan graph DAG. `order` = daftar node dalam urutan topologis."""
    try:
        wf = Workflow.model_validate(raw_input)
    except PydanticValidationError as exc:
        return ValidationErr(ok=False, errors=_format_pydantic_errors(exc, raw_input))

    errors: list[dict[str, Any]] = []
    by_id: dict[str, WorkflowNode] = {}
    for n in wf.nodes:
        if n.id in by_id:
            errors.append({"message": f'node "{n.id}": id duplikat', "node": n.id})
        by_id[n.id] = n

    triggers = [n for n in wf.nodes if n.type in TRIGGERS]
    if len(triggers) != 1:
        errors.append({"message": f"workflow harus punya tepat 1 trigger, ditemukan {len(triggers)}"})

    results = [n for n in wf.nodes if n.type == "result"]
    if len(results) > 1:
        for n in results:
            errors.append({"message": f'node "{n.id}": workflow hanya boleh punya 1 result', "node": n.id})

    for n in wf.nodes:
        if isinstance(n, ScheduleTriggerNode):
            try:
                validate_cron_and_tz(n.params.cron, n.params.timezone)
            except ValueError as exc:
                errors.append({"message": f'node "{n.id}": cron tidak valid: {exc}', "node": n.id})

        if isinstance(n, (LlmNode, AgentNode)):
            if n.params.provider not in KNOWN_PROVIDERS:
                errors.append({"message": f'node "{n.id}": provider "{n.params.provider}" tidak dikenal', "node": n.id})
            if n.params.provider in ("openai", "anthropic") and not n.params.credential:
                errors.append(
                    {"message": f'node "{n.id}": provider "{n.params.provider}" butuh params.credential', "node": n.id}
                )
            if n.params.provider == "custom-url" and not n.params.base_url:
                errors.append({"message": f'node "{n.id}": provider "custom-url" butuh params.baseUrl', "node": n.id})
            if n.params.output == "json":
                if n.params.schema_ is None:
                    errors.append({"message": f'node "{n.id}": output "json" butuh params.schema', "node": n.id})
                else:
                    try:
                        validate_json_schema_obj(n.params.schema_)
                    except (ValueError, js_exceptions.SchemaError) as exc:
                        errors.append(
                            {"message": f'node "{n.id}": params.schema tidak valid: {exc}', "node": n.id}
                        )

        if isinstance(n, ExecuteWorkflowNode) and n.params.mode == "batch" and n.params.field is not None:
            errors.append({"message": f'node "{n.id}": params.field hanya berlaku untuk mode "perItem"', "node": n.id})

        if isinstance(n, KnowledgeNode):
            if n.params.operation == "search" and not (n.params.query or "").strip():
                errors.append({"message": f'node "{n.id}": operation "search" butuh params.query', "node": n.id})
            if n.params.operation == "upsert":
                if not (n.params.doc_id or "").strip():
                    errors.append({"message": f'node "{n.id}": operation "upsert" butuh params.docId', "node": n.id})
                if not (n.params.content or "").strip():
                    errors.append({"message": f'node "{n.id}": operation "upsert" butuh params.content', "node": n.id})
            if n.params.operation == "delete" and not (n.params.doc_id or "").strip():
                errors.append({"message": f'node "{n.id}": operation "delete" butuh params.docId', "node": n.id})

        if isinstance(n, AgentNode):
            seen_tools: set[str] = set()
            dup_tool: str | None = None
            for t in n.params.tools:
                if t.name in seen_tools and dup_tool is None:
                    dup_tool = t.name
                seen_tools.add(t.name)
            if dup_tool is not None:
                errors.append({"message": f'node "{n.id}": nama tool "{dup_tool}" duplikat', "node": n.id})
            for t in n.params.tools:
                if isinstance(t, KnowledgeToolDef):
                    continue
                try:
                    validate_json_schema_obj(t.input_schema)
                except (ValueError, js_exceptions.SchemaError) as exc:
                    errors.append(
                        {"message": f'node "{n.id}": inputSchema tool "{t.name}" tidak valid: {exc}', "node": n.id}
                    )

    incoming: dict[str, int] = {}
    seen_connections: set[tuple[str, str, str]] = set()
    for index, c in enumerate(wf.connections):
        label = f"connection {c.from_}.{c.output} -> {c.to}"
        key = (c.from_, c.output, c.to)
        if key in seen_connections:
            errors.append({"message": f"{label}: connection duplikat", "connection": index})
        seen_connections.add(key)

        src = by_id.get(c.from_)
        dst = by_id.get(c.to)
        if src is None:
            errors.append({"message": f'{label}: node "{c.from_}" tidak ada', "connection": index})
        elif c.output not in OUTPUTS[src.type]:
            errors.append(
                {"message": f'{label}: node "{c.from_}" tidak punya output "{c.output}"', "connection": index}
            )
        if dst is None:
            errors.append({"message": f'{label}: node "{c.to}" tidak ada', "connection": index})
        elif dst.type in TRIGGERS:
            errors.append(
                {"message": f"{label}: trigger tidak boleh punya connection masuk", "connection": index}
            )
        incoming[c.to] = incoming.get(c.to, 0) + 1

    for node_id, count in incoming.items():
        node_obj = by_id.get(node_id)
        if node_obj is not None and node_obj.type != "merge" and count > 1:
            errors.append(
                {
                    "message": f'node "{node_id}": hanya merge yang boleh punya lebih dari 1 connection masuk',
                    "node": node_id,
                }
            )

    if errors:
        return ValidationErr(ok=False, errors=errors)

    wf_dict = dump_model(wf)
    nodes_dict = wf_dict["nodes"]
    conns_dict = wf_dict["connections"]
    node_map = {n["id"]: n for n in nodes_dict}

    # Topological sort Kahn; urutan stabil mengikuti nodes[].
    indegree = {n["id"]: incoming.get(n["id"], 0) for n in nodes_dict}
    order: list[dict[str, Any]] = []
    ready = [n for n in nodes_dict if indegree[n["id"]] == 0]
    while ready:
        current = ready.pop(0)
        order.append(current)
        for c in conns_dict:
            if c["from"] == current["id"]:
                indegree[c["to"]] -= 1
                if indegree[c["to"]] == 0:
                    ready.append(node_map[c["to"]])

    if len(order) != len(nodes_dict):
        ordered_ids = {n["id"] for n in order}
        stuck = [n["id"] for n in nodes_dict if n["id"] not in ordered_ids]
        joined = ", ".join(stuck)
        return ValidationErr(
            ok=False,
            errors=[{"message": f"graph mengandung cycle di antara node: {joined}", "node": nid} for nid in stuck],
        )

    return ValidationOk(ok=True, workflow=wf_dict, order=order)
