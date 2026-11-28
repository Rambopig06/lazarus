# Product: Lazarus

Lazarus resurrects dead code. A user pastes a public GitHub repository URL. Lazarus finds the repo's "time of death" (last commit date), collects its dependency declarations (or infers them from imports), and resolves every Python dependency to the newest version that existed on PyPI at that date. It then produces a "resurrection kit": a pinned Dockerfile, a lock file, a one-line `uv pip install --exclude-newer` alternative, and a "death certificate" report listing risks with confidence levels.

## Users
- Graduate students and researchers trying to run code from papers
- Developers reviving old projects or evaluating abandoned libraries
- AI coding agents (via the lazarus-mcp server) that need a working environment before editing old repos

## Core features (priority order)
1. Time of death: last commit date via GitHub API (user may override the date)
2. Relic collection: parse requirements.txt, setup.py, setup.cfg, pyproject.toml, Pipfile, environment.yml; if none exist, scan .py imports and map import names to PyPI names
3. Time-travel resolution: pick, per package, the newest PyPI release uploaded on or before the time of death; respect versions the repo already pins; pick the Python version that was current at that date
4. Resurrection kit: Dockerfile, requirements.lock.txt, RESURRECTION.md, exclude-newer one-liner
5. Death certificate: missing/yanked packages, packages that did not exist yet, Python version conflicts, GPU/CUDA/system-library warnings, a confidence level per item
6. (stretch) lazarus-mcp: the same logic exposed as MCP tools for Kiro and other agents

## Principles
- Honesty over magic: never claim a kit will run if confidence is low; show why
- Python only for v1; say so clearly in the UI
- No accounts, no server-side storage, no API keys required (optional GitHub token stays in the browser)
- The Halloween/graveyard theme must never hurt readability (WCAG AA, keyboard navigable)
