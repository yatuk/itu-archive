// docs/_worker.js: MCP sunucusu ve Markdown çıktısı (yayındaki dosyalarla).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import worker, { htmlToMarkdown, normalizeCode, slugify, SERVER_CARD, TOOLS } from '../../docs/_worker.js';

const ROOT = new URL('../../docs/', import.meta.url);
const seen = [];
const env = {
  ASSETS: {
    async fetch(req) {
      const { pathname } = new URL(req.url);
      seen.push(pathname);
      const file = pathname.endsWith('/') ? `${pathname}index.html` : pathname;
      try {
        const body = await readFile(new URL('.' + file, ROOT));
        return new Response(body, { headers: { 'Content-Type': file.endsWith('.json') ? 'application/json' : 'text/html; charset=utf-8' } });
      } catch {
        return new Response('yok', { status: 404, headers: { 'Content-Type': 'text/html' } });
      }
    },
  },
};
const call = async (body, init = {}) => {
  const res = await worker.fetch(new Request('https://itu-ders.com/mcp', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), ...init }), env);
  return { status: res.status, headers: res.headers, body: res.status === 202 || res.status === 204 ? null : await res.json() };
};
const tool = async (name, args) => (await call({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name, arguments: args } })).body.result;

test('ders kodu ve slug her yazımdan çözülür', () => {
  for (const s of ['mat103e', 'MAT-103E', 'mat 103 e', ' Mat 103E ']) assert.equal(normalizeCode(s), 'MAT 103E');
  assert.equal(normalizeCode('../data'), null);
  assert.equal(slugify('Işıl Çağrı GÜNEŞ'), 'isil-cagri-gunes');
});

test('HTML tablo, bağlantı ve listeleri Markdown olur, betikler düşer', () => {
  const md = htmlToMarkdown('<title>A &amp; B</title><main><script>x()</script><h1>Ders</h1><p>Bir <a href="/ders/mat-103/">MAT 103</a> &lt;x&gt;</p><table><thead><tr><th>Dönem</th><th>Not</th></tr></thead><tbody><tr><td>Güz</td><td><b>5</b></td></tr></tbody></table><ul><li>bir</li><li>iki</li></ul></main>');
  assert.match(md, /title: "A & B"/);
  assert.match(md, /# Ders\n/);
  assert.match(md, /Bir \[MAT 103\]\(https:\/\/itu-ders\.com\/ders\/mat-103\/\) <x>/);
  assert.match(md, /\| Dönem \| Not \|\n\| --- \| --- \|\n\| Güz \| 5 \|/);
  assert.match(md, /- bir\n- iki/);
  assert.doesNotMatch(md, /x\(\)/);
});

test('MCP el sıkışması, bildirim, araç listesi ve hatalar', async () => {
  const init = await call({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } });
  assert.equal(init.body.result.protocolVersion, '2025-06-18');
  assert.equal(init.headers.get('Access-Control-Allow-Origin'), '*');
  assert.equal((await call({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '1999-01-01' } })).body.result.protocolVersion, '2025-11-25');
  assert.equal((await call({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
  const list = (await call({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).body.result.tools;
  assert.equal(list.length, TOOLS.length);
  assert.ok(list.every((t) => t.inputSchema.type === 'object' && t.annotations.readOnlyHint && !('run' in t)));
  assert.equal((await call('{bozuk')).body.error.code, -32700);
  assert.equal((await call([])).status, 400);
  assert.equal((await call({ jsonrpc: '2.0', id: 3, method: 'yok' })).body.error.code, -32601);
  assert.equal((await call('x'.repeat(70000))).status, 413);
  assert.equal((await worker.fetch(new Request('https://itu-ders.com/mcp'), env)).status, 405);
});

test('araçlar gerçek veriden cevap verir', async () => {
  const c = await tool('get_course', { code: 'mat103' });
  assert.equal(c.isError, undefined);
  assert.match(c.content[0].text, /MAT 103/);
  assert.match(c.content[0].text, /finali/);
  assert.match((await tool('search_courses', { query: 'olasilik' })).content[0].text, /MAT 271/);
  assert.match((await tool('get_grade_distribution', { code: 'MAT 103E' })).content[0].text, /FF\/VF %/);
  const y = (await tool('list_term_courses', { term: '2025-2026-yaz', branch: 'mat', limit: 3 })).content[0].text;
  assert.match(y, /MAT 271E/);
  assert.match((await tool('list_term_courses', { term: '2024-2025-yaz', limit: 2 })).content[0].text, /yazılan sayıları arşivde yok/);
  assert.match((await tool('get_instructor', { name: 'Yusuf Yaslan' })).content[0].text, /BLG/);
  assert.match((await tool('get_academic_calendar', {})).content[0].text, /Ocak 2027|202\d/);
});

test('geçersiz girdi açıklayıcı hata döner, yol dışına çıkamaz', async () => {
  for (const [n, a] of [['get_course', {}], ['get_course', { code: '../../x' }], ['get_course', { code: 'ZZZ 999' }], ['list_term_courses', { term: '../index' }], ['search_courses', { query: 'a' }], ['search_courses', { query: 'mat', limit: 0 }], ['get_instructor', { name: '../../data/index.json' }], ['get_course', { code: 5 }]]) {
    assert.equal((await tool(n, a)).isError, true, JSON.stringify([n, a]));
  }
  assert.ok(seen.every((p) => !p.includes('..')));
});

test('/md sayfayı Markdown verir; veri dosyasını ve olmayan sayfayı vermez', async () => {
  const get = (p, method = 'GET') => worker.fetch(new Request('https://itu-ders.com' + p, { method }), env);
  const ok = await get('/md/ders/mat-103/');
  assert.equal(ok.headers.get('Content-Type'), 'text/markdown; charset=utf-8');
  assert.match(ok.headers.get('Link'), /rel="canonical"/);
  assert.match(await ok.text(), /^---\ntitle: /);
  assert.equal((await get('/md/')).status, 200);
  assert.equal((await get('/md/olmayan/')).status, 404);
  assert.equal((await get('/md/data/index.json')).status, 404);
  assert.equal((await get('/md/', 'POST')).status, 405);
  const card = await get('/mcp/server-card');
  assert.match(card.headers.get('Content-Type'), /mcp-server-card\+json/);
  assert.ok(SERVER_CARD.description.length <= 100);
});
