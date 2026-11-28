# Tech

- Vite + React + TypeScript, static site deployed on Vercel free tier
- Runs in the browser: GitHub REST API and PyPI JSON API both allow CORS and need no key
  - GitHub unauthenticated limit is 60 requests/hour: fetch the git tree once, then only the dependency files needed; optional personal token field stored only in sessionStorage
  - PyPI: https://pypi.org/pypi/{name}/json gives every release with upload_time and yanked flags
- Pure, framework-free logic in src/lib (shared by the web app and the MCP server):
  - parsers/ (requirements, setup.py via regex/AST-lite, pyproject, Pipfile, environment.yml)
  - importScan.ts + importMap.ts (import name → PyPI name)
  - resolveAtDate.ts (time-travel resolver), pythonForDate.ts
  - kit/ (dockerfile.ts, lockfile.ts, report.ts)
- Tests: Vitest; property-based tests with fast-check for the resolver and parsers
- MCP server (stretch): /mcp, TypeScript, @modelcontextprotocol/sdk, stdio transport
- License: MIT
- Be polite to APIs: cache responses in memory, max 6 concurrent PyPI requests
