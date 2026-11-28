# AGENTS.md — Takyk Coder Workspace Instructions

This repository contains **Takyk Coder**, an autonomous coding and general-purpose AI agent harness built around `https://takykai.com.tm/api/v1/`.

## Guidelines
- Use `read_file`, `glob_files`, and `grep_search` before modifying files.
- Keep zero runtime external dependencies so the compiled `dist/cli.js` works offline and on local TMCell networks without requiring external package downloads.
- Validate changes using `npm run build` and `npm run selftest`.
