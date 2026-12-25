import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const pkg = JSON.parse(readFileSync(resolve(__dirname, '../../package.json'), 'utf8'));
/** Gera o service worker com a lista exata dos arquivos desta versão. */
function offline(): Plugin {
  let out = '';
  return {
    name: 'cred-offline', apply: 'build', configResolved(c) { out = c.build.outDir; },
    writeBundle(_, bundle) {
      const pub = (d: string, base = ''): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? pub(join(d, f), `${base}${f}/`) : [`${base}${f}`]));
      const files = [...Object.keys(bundle), ...pub(resolve(__dirname, 'public')).filter((f) => /^(icon|manifest|favicon)/.test(f))].filter((f) => !f.endsWith('.map') && !/^(index|404|privacidade|termos|telas|assets\/(inicio|landing))/.test(f)).sort();
      const urls = files.map((f) => '/' + f.replace(/(^|\/)index\.html$/, '$1'));
      const v = createHash('sha256').update(files.join() + Object.values(bundle).map((b: any) => b.code ?? '').join('')).digest('hex').slice(0, 12);
      const src = readFileSync(resolve(__dirname, 'src/sw.js'), 'utf8').replace('__VERSION__', v).replace('__FILES__', JSON.stringify(urls));
      writeFileSync(join(out, 'sw.js'), src);
    },
  };
}
export default defineConfig({
  plugins: [react(), offline()],
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  server: { proxy: { '/api': 'http://127.0.0.1:8787' } },
  build: {
    outDir: resolve(__dirname, 'dist'), emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 700,
    rollupOptions: { input: { inicio: resolve(__dirname, 'index.html'), app: resolve(__dirname, 'app/index.html'), privacidade: resolve(__dirname, 'privacidade/index.html'), termos: resolve(__dirname, 'termos/index.html'), erro: resolve(__dirname, '404.html') } },
  },
});
