// Dönem sayfaları (/dersler/<dönem>/) ve /not-dagilimi/ şablonu.
//
// Yaşanmış hata: genel "table { min-width: 900px }" kuralı yüzünden telefonda
// kontenjan sütunu ekran dışında kalıyor, kutu kırptığı için taşma testi de
// bunu görmüyordu. Bu yüzden hücrelerin gerçekten ekranda olduğu ölçülür.

import { test, expect } from '@playwright/test';

const DONEMLER = ['2025-2026-yaz', '2025-2026-bahar', '2026-2027-guz', '2025-2026-guz'];

for (const donem of DONEMLER) {
  test(`dönem sayfası telefonda bütün sütunları gösterir: ${donem}`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`/dersler/${donem}/`);
    await expect(page.locator('.ap-open')).toHaveAttribute('href', donem === '2026-2027-guz' ? /#dersler$/ : new RegExp(`term=${donem}#dersler`));
    const satir = page.locator('#ap-t tbody tr').first();
    for (const kutu of [await satir.locator('td.q').boundingBox(), await satir.locator('.ap-h').boundingBox(), await page.locator('.ap-years li').last().boundingBox()]) {
      expect(kutu.x + kutu.width).toBeLessThanOrEqual(375 - 15);
    }
  });
}

test('dönem araması Türkçe adla İngilizce dersi bulur, süzgeç sıfırlanır', async ({ page }) => {
  await page.goto('/dersler/2025-2026-yaz/');
  const satirlar = page.locator('#ap-t tbody tr');
  await page.locator('#ap-q').fill('olasilik');
  await expect(satirlar).toHaveCount(1);
  await expect(satirlar.first()).toContainText('MAT 271E');
  await page.locator('#ap-q').fill('zzzz');
  await expect(page.locator('#ap-none')).toBeVisible();
  await page.locator('#ap-q').fill('');
  await expect(satirlar.first()).toContainText('ING 201A');
  await page.locator('#ap-more').click();
  await expect(satirlar).toHaveCount(197);
});

test('not dağılımı araması grafiği aynı sayfada değiştirir', async ({ page }) => {
  await page.goto('/not-dagilimi/');
  await page.locator('#hub-q').fill('mat271');
  await page.locator('#gh-hits a').first().click();
  await expect(page.locator('#gh-code')).toHaveText('MAT 271');
  await expect(page.locator('#gh-go')).toHaveAttribute('href', '/ders/mat-271/');
  await expect(page.locator('#gh-bars li')).toHaveCount(15);
  await page.locator('[data-gh-tab="f"]').click();
  await expect(page.locator('[data-gh-body="f"] tr').first()).toBeVisible();
  await expect(page.locator('[data-gh-body="n"]')).toBeHidden();
});

test('dönem ve not sayfaları JavaScript olmadan listeyi gösterir', async ({ browser }) => {
  const ctx = await browser.newContext({ javaScriptEnabled: false });
  const page = await ctx.newPage();
  await page.goto('/dersler/2025-2026-yaz/');
  await expect(page.locator('#ap-t tbody tr').last()).toBeVisible();
  await expect(page.locator('#ap-q')).toBeHidden();
  await page.goto('/not-dagilimi/');
  await expect(page.locator('[data-gh-body="n"] tr').last()).toBeVisible();
  await expect(page.locator('#hub-q')).toBeHidden();
  await ctx.close();
});
