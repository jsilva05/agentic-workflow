## Platform notes: web
- Invoke the `web:reflex-web` skill: Core in `web/core` (TypeScript, no DOM), React views in `web/app`, the CLI in `web/cli`.
- Use Bun: `bun install`, `bun test`, `bun run`. Typecheck with `bunx tsc -p web/core --noEmit` (and `web/app`).
- Keep views accessible: semantic HTML, labels, keyboard support.
