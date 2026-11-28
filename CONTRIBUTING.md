# Contributing to Lazarus

Thanks for helping raise the dead. Lazarus is small on purpose: every stage of the pipeline is a pure
TypeScript module in `src/lib/` that takes an injectable `fetch`, so the same code runs in the browser,
in the CLI demo and in the MCP server — and can be tested without a network.

## Setup

```bash
npm install
npm run dev        # web app on http://localhost:5173
npm test           # all tests (unit + property + offline integration)
npm run build      # typecheck + production build
npm run build:pages  # build for GitHub Pages (served from /lazarus/)
```

## Test strategy

| Layer | Where | What it proves |
|---|---|---|
| Unit (Vitest) | `src/lib/__tests__/*.test.ts` | Each parser, the GitHub and PyPI clients (mocked `fetch`), the resolver, kit generators and certificate rules |
| Property-based (fast-check, ≥100 runs each) | `src/lib/__tests__/props.test.ts` | The five correctness properties from the design: time-travel invariant, exact-pin preservation, lock-file round-trip, parser round-trip for all six formats, PyPI concurrency ≤ 6 |
| Offline integration | `src/lib/__tests__/integration.test.ts` + `/examples` | The full pipeline on fixture repos with GitHub and PyPI served from local files; also checks that identical inputs give identical outputs |

Rules of thumb:

- **No real network in tests.** Pass a fake `fetch` (see `integration.test.ts` for a full GitHub + PyPI fake).
- **Fix the spec first.** Behaviour is specified in `.kiro/specs/time-travel-resurrection/` (requirements →
  design → tasks). If a change alters behaviour, update `requirements.md` and `tasks.md` in the same PR.
- **Every new parser gets a round-trip property** in `props.test.ts`.
- **Honesty over magic.** If the resolver is unsure, it must say so in the death certificate rather than guess.

## Adding a fixture repo

1. Create `examples/<name>/repo/` with the files the dead repo had.
2. Add `examples/<name>/fixture.json` with `owner`, `repo`, `sha`, `commitDate`, the PyPI releases the test
   should see, and the `expectedLock`.
3. Add `<name>` to the list at the bottom of `integration.test.ts`.

## Kiro

The project was built spec-first in [Kiro](https://kiro.dev). Steering files live in `.kiro/steering/`,
the spec in `.kiro/specs/`, and agent hooks in `.kiro/hooks/` (tests on save, spec drift checks).
