# Contributing to OpenMDM

Thanks for helping! Issues and pull requests in English or German are welcome.

## Reporting bugs

Open an issue with: OpenMDM version, server OS, Node.js version, Android version and device model, what you did,
what you expected and what happened. Logs help (`journalctl -u openmdm`, device *Ereignisse*). **Remove personal data,
domains and keys** before posting.

Security problems: please **don't** open a public issue – see [SECURITY.md](SECURITY.md).

## Development setup

See [docs/en/building.md](docs/en/building.md). In short:

```bash
cd server && npm install && npm run dev      # API on :8080
cd web && npm install && npm run dev         # UI on :5173
```

## Pull requests

- One topic per pull request; describe the motivation.
- Server changes: `npm run typecheck` and `npm test` in `server/` must pass; add a test for new API behaviour.
- Web changes: `npm run build` in `web/` must pass.
- Android changes: `./gradlew assembleDebug` must pass; mention which devices/Android versions you tested on.
- Keep the code style of the surrounding code. The server uses Node's native TypeScript support, so only
  *erasable* TypeScript syntax is allowed (no enums, no parameter properties, imports with `.ts` extension).
- User-facing texts are currently German.
- Never commit secrets, keystores, `.env` files or databases.

By contributing you agree that your contribution is licensed under the Apache License 2.0, the license of this project.
