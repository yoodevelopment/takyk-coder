# Contributing

## Development setup

Takyk Coder requires Node.js 18 or newer.

```powershell
npm ci
npm run check
```

`npm run check` compiles the TypeScript sources and runs the self-test suite. Keep runtime code dependency-free so the generated `dist/cli.js` can run without downloading packages at runtime.

Please open an issue before larger changes so the intended behavior can be discussed first.
