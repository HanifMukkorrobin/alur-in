"""Verifikasi paritas schema.py terhadap schema/workflow.schema.json serta validasi fixture & workflows."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import get_args

from alur_engine.schema import KNOWN_PROVIDERS, OUTPUTS, NodeType, Workflow, validate

ROOT = Path(__file__).resolve().parents[2]
SCHEMA_PATH = ROOT / "schema" / "workflow.schema.json"


def _field_alias_keys(model_cls: type) -> set[str]:
    return {info.alias or name for name, info in model_cls.model_fields.items()}


def main() -> int:
    contract = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
    schema_nodes = contract["properties"]["nodes"]["items"]["oneOf"]
    contract_types = sorted(entry["properties"]["type"]["const"] for entry in schema_nodes)
    py_types = sorted(get_args(NodeType))

    assert contract_types == py_types, f"NodeType mismatch: {py_types} != {contract_types}"
    assert sorted(OUTPUTS.keys()) == contract_types, "OUTPUTS keys tidak lengkap"

    # Cocokkan setiap field params per jenis node di Pydantic union.
    node_union = Workflow.model_fields["nodes"].annotation
    union_members = get_args(get_args(get_args(node_union)[0])[0])
    by_type: dict[str, type] = {}
    for member in union_members:
        lit = get_args(member.model_fields["type"].annotation)[0]
        by_type[lit] = member

    for entry in schema_nodes:
        node_type = entry["properties"]["type"]["const"]
        contract_param_keys = sorted(entry["properties"]["params"]["properties"].keys())
        params_model = by_type[node_type].model_fields["params"].annotation
        py_param_keys = sorted(_field_alias_keys(params_model))
        assert py_param_keys == contract_param_keys, (
            f"Param mismatch pada node '{node_type}': python={py_param_keys} != contract={contract_param_keys}"
        )

    # Validasi seluruh workflow nyata (strict) dan fixture test (izinkan provider "mock").
    checked_files: list[Path] = []
    wf_dir = ROOT / "workflows"
    if wf_dir.is_dir():
        for wf_path in sorted(wf_dir.glob("*.json")):
            raw = json.loads(wf_path.read_text(encoding="utf-8"))
            res = validate(raw)
            assert res.ok, f"Validasi gagal untuk {wf_path}: {res}"
            checked_files.append(wf_path)

    fix_dir = ROOT / "engine" / "test" / "fixtures"
    if fix_dir.is_dir():
        KNOWN_PROVIDERS.add("mock")
        try:
            for wf_path in sorted(fix_dir.glob("*.json")):
                raw = json.loads(wf_path.read_text(encoding="utf-8"))
                res = validate(raw)
                assert res.ok, f"Validasi gagal untuk {wf_path}: {res}"
                checked_files.append(wf_path)
        finally:
            KNOWN_PROVIDERS.discard("mock")

    print(
        f"OK: {len(contract_types)} NodeType & seluruh parameter cocok dengan {SCHEMA_PATH.name}; "
        f"{len(checked_files)} file workflow/fixture tervalidasi."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
