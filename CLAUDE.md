# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Protokol Kerja Agen (Wajib Dipatuhi Tanpa Pengecualian)

1. Prinsip YAGNI (You Aren't Gonna Need It): Hanya bangun fitur dan kode yang benar-benar dibutuhkan saat ini.
2. Jangan Over-Engineer: Gunakan solusi yang paling sederhana, langsung, dan mudah dipelihara.
3. Dilarang Improvisasi Tanpa Klarifikasi: Jangan pernah menambahkan fitur tambahan, mengubah alur, atau membuat asumsi sepihak di luar yang telah disepakati.
4. Wajib Planning Sebelum Menyentuh Kode: Selalu buat dan paparkan rencana kerja (plan) yang jelas sebelum membuat atau memodifikasi file kode apa pun.
5. Selalu Minta Klarifikasi untuk Hal Ambigu: Jika menemukan instruksi atau kebutuhan yang kurang jelas/ambigu, berhenti dan tanyakan kepada pengguna terlebih dahulu.
6. Tunggu Konfirmasi Pengguna: Jangan langsung mengeksekusi penulisan/perubahan kode sebelum pengguna memberikan persetujuan/konfirmasi atas rencana yang diajukan.

## Konteks Proyek

Status: Fase 1–6 selesai beserta Reengineering *side-by-side* ke Python FastAPI (`engine-py/`) dan Svelte 5 Runes + Tailwind CSS v4 (`editor-svelte/`). Detail lengkap di [docs/SPEC.md](docs/SPEC.md) dan [docs/SPEC-REENGINEERING.md](docs/SPEC-REENGINEERING.md).

Panduan utama proyek (peta repo, invarian arsitektur, ubiquitous language, katalog Node, semantik Execution, HTTP API, env var) ada di AGENTS.md dan dimuat di bawah. Sumber kebenaran tetap [docs/SPEC.md](docs/SPEC.md) dan [docs/SPEC-REENGINEERING.md](docs/SPEC-REENGINEERING.md); jika berbeda, ikuti SPEC.

@AGENTS.md

## Aturan per Area (baca sebelum mengedit)

Aturan rinci per folder ada di `.agents/rules/` dan tidak dimuat otomatis oleh Claude Code. Baca file yang sesuai sebelum menyentuh areanya:

- `engine/**` atau `schema/workflow.schema.json` → [.agents/rules/engine.md](.agents/rules/engine.md)
- `engine-py/**` atau `schema/workflow.schema.json` → [.agents/rules/engine-py.md](.agents/rules/engine-py.md)
- `editor/**` → [.agents/rules/editor.md](.agents/rules/editor.md)
- `editor-svelte/**` → [.agents/rules/editor-svelte.md](.agents/rules/editor-svelte.md)
- `workflows/*.json` atau `engine/test/fixtures/*.json` → [.agents/rules/workflows-json.md](.agents/rules/workflows-json.md)
- Pekerjaan desain/UI editor → [PRODUCT.md](PRODUCT.md) (pengguna & tujuan) dan [DESIGN.md](DESIGN.md) (token & sistem visual)

## Verifikasi

```bash
cd engine-py && uv run python scripts/check_schema.py && uv run ruff check src tests scripts && uv run mypy src && uv run pytest -v  # setelah mengedit engine-py/
cd editor-svelte && npm run typecheck && npm test && npm run build  # setelah mengedit editor-svelte/
cd engine && npm run typecheck && npm test                # setelah mengedit engine/
cd editor && npm run typecheck && npm test && npm run build   # setelah mengedit editor/
```

Menjalankan satu test (filter nama test `node:test`):

```bash
cd engine && node --test --test-concurrency=1 --test-name-pattern="approval" test/
```
