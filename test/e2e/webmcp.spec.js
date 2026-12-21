// WebMCP: destekleyen tarayıcıda /mcp araçları kaydolur, desteklemeyende
// hiçbir ek istek yapılmaz.
import { test, expect } from '@playwright/test';

for (const yol of ['/', '/ders/mat-103/']) {
  test(`WebMCP araçları kaydolur ve /mcp'ye gider: ${yol}`, async ({ page }) => {
    await page.addInitScript(() => {
      window.__araclar = [];
      Object.defineProperty(document, 'modelContext', { value: { registerTool: (t) => window.__araclar.push(t) } });
    });
    await page.route('**/mcp', async (route) => {
      const { method, params } = route.request().postDataJSON();
      const result = method === 'tools/list' ? { tools: [{ name: 'get_course', title: 'Ders', description: 'd', inputSchema: { type: 'object' } }] } : { content: [{ type: 'text', text: params.arguments.code }] };
      await route.fulfill({ json: { jsonrpc: '2.0', id: 1, result } });
    });
    await page.goto(yol);
    await expect.poll(() => page.evaluate(() => window.__araclar.length)).toBe(1);
    expect(await page.evaluate(async () => (await window.__araclar[0].execute({ code: 'MAT 103' })).content[0].text)).toBe('MAT 103');
  });

  test(`WebMCP olmayan tarayıcıda istek yok: ${yol}`, async ({ page }) => {
    const istekler = [];
    page.on('request', (r) => /webmcp|\/mcp$/.test(r.url()) && istekler.push(r.url()));
    await page.goto(yol, { waitUntil: 'load' });
    const destekli = await page.evaluate(() => !!(window.toolManager || document.modelContext));
    test.skip(destekli, 'tarayıcı WebMCP destekliyor');
    expect(istekler).toEqual([]);
  });
}
