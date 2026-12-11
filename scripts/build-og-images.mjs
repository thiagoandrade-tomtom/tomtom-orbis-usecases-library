/* Renders each use case's menu figure as a 1200×630 link-preview PNG into
   public/og/<mapType>.png, using og-capture.html and headless Chrome.
   Run after adding or redrawing a figure:  npm run build:og
   Set CHROME=/path/to/chrome if Chrome isn't in the default macOS spot. */
import { createServer } from 'vite';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const run = promisify(execFile);
import { readdirSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME
  ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const cases = readdirSync('src/render/hairline/figures').map(f => f.replace(/\.js$/, ''));
mkdirSync('public/og', { recursive: true });

const server = await createServer({ server: { port: 5190, strictPort: true }, logLevel: 'error' });
await server.listen();
try {
  for (const slug of cases) {
    await run(CHROME, [
      '--headless=new', '--disable-gpu', '--hide-scrollbars',
      '--window-size=1200,630', '--virtual-time-budget=4000',
      `--user-data-dir=${mkdtempSync(join(tmpdir(), 'og-chrome-'))}`,
      `--screenshot=public/og/${slug}.png`,
      `http://localhost:5190/og-capture.html?case=${slug}`,
    ], { timeout: 30000, killSignal: 'SIGKILL' });
    console.log('og', slug);
  }
} finally { await server.close(); }
