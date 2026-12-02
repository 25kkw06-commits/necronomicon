---
inclusion: always
---

# Product: Necronomicon — COBOL Resurrection Lab

## One line
Paste dead COBOL, watch it rise: an in-browser tool that parses legacy COBOL, explains it, draws its control flow, and resurrects it as runnable modern JavaScript you can execute side by side.

## Why it matters (real problem)
Banks, insurers and governments still run on COBOL. The engineers who wrote it are retiring, and new developers cannot read it. Onboarding onto a COBOL codebase takes months. Necronomicon gives a newcomer an instant map of an unfamiliar program: what data it holds, which paragraphs call which, and what it actually does when run.

## Who it is for
- Junior developers inheriting a legacy COBOL system
- Students learning how mainframe-era programs are structured
- Modernization teams estimating a migration

## Category
Kiroween 2026 — **Resurrection** ("bring your favorite dead technology back to life").

## Non-negotiables
- Runs 100% in the browser. No backend, no API keys, no data leaves the page (legacy code is often confidential).
- Deterministic: same input gives the same output. No LLM in the core path.
- Honest scope: supports a clearly documented COBOL subset; unsupported statements are shown as "still entombed" warnings, never silently dropped.
- Spooky but readable: an abandoned mainframe machine room, but text contrast meets WCAG AA and every animation respects `prefers-reduced-motion`.
