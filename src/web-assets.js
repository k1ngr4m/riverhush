import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { ROOT } from './storage.js';

const root = path.join(ROOT, 'web', 'out');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ico': 'image/x-icon' };

export function sendWebAsset(res, route) {
  const pages = { '/': 'index.html', '/auth': 'auth.html', '/rooms': 'rooms.html' };
  const name = (Object.hasOwn(pages, route) ? pages[route] : null) || (route.startsWith('/_next/static/') || ['/app.js', '/rooms.js'].includes(route) ? route.slice(1) : null);
  if (!name) return false;
  const file = path.resolve(root, name);
  if (!file.startsWith(root + path.sep)) return false;
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('页面资源不存在；开发环境请先运行 npm run build。');
    return true;
  }
  const body = fs.readFileSync(file), ext = path.extname(file);
  // Allow only the exact inline bootstrap scripts emitted by this build.
  const hashes = ext === '.html' ? [...body.toString().matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)]
    .filter(match => match[1]).map(match => `'sha256-${createHash('sha256').update(match[1]).digest('base64')}'`).join(' ') : '';
  res.writeHead(200, {
    'Content-Type': (types[ext] || 'application/octet-stream') + (['.html', '.js', '.css', '.json', '.svg'].includes(ext) ? '; charset=utf-8' : ''),
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': `default-src 'self'; style-src 'self'; script-src 'self' ${hashes}; img-src 'self' data:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`,
  });
  res.end(body);
  return true;
}
