# Structure

- /src/components — UI components (PascalCase, one per file)
- /src/lib — pure logic, no React imports; every module has tests in /src/lib/__tests__
- /mcp — lazarus-mcp server reusing /src/lib
- /examples — real old repos verified to resurrect (used in the demo)
- /.kiro — specs, hooks, steering (always committed)
- README.md — what it is, live URL, how to run, how Kiro was used
