import { defineConfig, type Plugin } from 'vite';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';

// Keep the canonical and packaged builds reproducible. Hash the final HTML
// (including the content-hashed entry) and the unhashed PWA worker.
function releaseMarker(): Plugin {
  return {
    name: 'hashibot-web-release', apply:'build', enforce:'post',
    generateBundle(_,bundle) {
      const index=bundle['index.html'];
      if (index?.type!=='asset'||typeof index.source!=='string') this.error('Expected an HTML entry');
      const build=createHash('sha256').update(index.source).update(readFileSync('public/service-worker.js'))
        .update(readFileSync('public/manifest.json')).digest('hex').slice(0,24);
      index.source=index.source.replace('</head>', `<meta name="hashibot-web-release" content="${build}"></head>`);
      this.emitFile({type:'asset',fileName:'web-release.json',source:JSON.stringify({schema:'hashibot-web/v1',build})});
    }
  };
}

export default defineConfig({
  plugins: [react(), releaseMarker()],
  server: {
    host: '0.0.0.0',
    port: 3000,
  },
  optimizeDeps: {
    exclude: ['lucide-react'],
  },
});
