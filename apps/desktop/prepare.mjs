// Copia a build web para dentro do aplicativo e grava o endereço do servidor.
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
const dir = new URL('.', import.meta.url), dist = new URL('../web/dist/', dir), server = (process.env.CRED_SERVER ?? '').replace(/\/+$/, '');
if (!existsSync(new URL('app/index.html', dist))) throw new Error('Rode "npm run build" na raiz antes');
if (!/^https:\/\/[\w.-]+$/.test(server) && !/^http:\/\/127\.0\.0\.1:\d+$/.test(server)) throw new Error('Defina CRED_SERVER com o endereço publicado, por exemplo https://cred-gestao.suaconta.workers.dev');
rmSync(new URL('app', dir), { recursive: true, force: true });
cpSync(dist, new URL('app', dir), { recursive: true, filter: (f) => !/[\\/]telas([\\/]|$)|sw\.js$/.test(f) });
mkdirSync(new URL('build', dir), { recursive: true }); cpSync(new URL('icon-512.png', dist), new URL('build/icon.png', dir));
writeFileSync(new URL('config.json', dir), JSON.stringify({ server }));
