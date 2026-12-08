import { test, expect } from '@playwright/test';

// The repo's index.html (what npm start serves at /) sends you to the demo editor, query string and all.
test('the root page opens the demo editor, keeping its query string', async ({ page }) => {
  page.on('dialog', (dialog) => dialog.dismiss());
  await page.goto('/?format=ped');
  await expect(page).toHaveURL(/\/localEditor\.html\?format=ped$/);
  await expect(page.locator('#canvas svg')).toBeVisible({ timeout: 10000 });
});
