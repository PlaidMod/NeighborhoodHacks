# Agent rules

These apply to every AI agent working in this repo. Before other work, read these two files in full:

1. **`INSTRUCTIONS.md`** is binding and takes precedence over any default you carry.
2. **`CLAUDE.md`** is the project guide for every agent, not only Claude Code: the handoff log, the plan stress test, which spec wins, commands, hosting, and the product rules that are easy to break. Its `@INSTRUCTIONS.md` line is an import that only some tools follow, so open that file yourself.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
