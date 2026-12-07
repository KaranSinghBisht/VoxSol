// Next.js declares this module for the web app (next/types/global.d.ts) and
// resolves it in its bundler; this package's own typecheck needs the
// declaration too. Tests alias it to an empty module (vitest.config.ts).
declare module 'server-only';
