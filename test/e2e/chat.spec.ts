import { test, expect } from '@playwright/test';

test('login and a router answer in the chat', async ({ page }) => {
  await page.goto('/');
  await page.fill('input[type=password]', 'e2e-pass');
  await page.keyboard.press('Enter');
  const box = page.getByPlaceholder(/message/i);
  await box.fill("what's running");
  await box.press('Enter');
  await expect(page.getByText('You have 1 project. Retina.ai is stopped.')).toBeVisible();
});
