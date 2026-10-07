import { defineConfig, type Plugin } from 'vite';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';

const shotDir = join(process.cwd(), 'shots');

function captureShots(): Plugin {
  return {
    name: 'capture-shots',
    configureServer(server) { server.middlewares.use('/__shot', shotHandler); },
    configurePreviewServer(server) { server.middlewares.use('/__shot', shotHandler); },
  };
}

function shotHandler(req: IncomingMessage, res: ServerResponse): void {
  const name = new URL(req.url ?? '', 'http://x').searchParams.get('name')?.replace(/[^\w-]/g, '') ?? 'shot';
  const chunks: Buffer[] = [];
  req.on('data', (c: Buffer) => chunks.push(c));
  req.on('end', () => {
    mkdirSync(shotDir, { recursive: true });
    const ext = name.endsWith('-json') ? 'json' : 'jpg';
    const dir = new URL(req.url ?? '', 'http://x').searchParams.get('dir')?.replace(/[^\w-]/g, '');
    const out = dir ? join(shotDir, dir) : shotDir;
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, `${name}.${ext}`), Buffer.concat(chunks));
    res.end('ok');
  });
}

export default defineConfig({
  plugins: [captureShots()],
  server: { port: 5173, strictPort: true, watch: { ignored: ['**/art/**', '**/.audit/**', '**/shots/**', '**/tests/**', '**/scripts/**'] } },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
});
