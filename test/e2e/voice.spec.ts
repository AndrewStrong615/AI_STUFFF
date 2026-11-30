import { test, expect, type Page } from '@playwright/test';

/**
 * Mocked Web Speech: SpeechRecognition delivers what the test says; speechSynthesis records
 * each utterance with a timestamp. WebSocket.send is wrapped to timestamp user_text frames.
 */
async function mockSpeech(page: Page) {
  await page.addInitScript(() => {
    type R = { transcript: string }[] & { isFinal: boolean };
    const w = window as unknown as Record<string, unknown>;
    const spoken: { text: string; at: number }[] = [];
    const sentAt: { text: string; channel: string; at: number }[] = [];
    w.__spoken = spoken;
    w.__sent = sentAt;
    w.__cancels = 0;

    class FakeRecognition {
      continuous = false; interimResults = false; lang = '';
      onresult: ((ev: { results: R[] }) => void) | null = null;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      running = false;
      results: R[] = [];
      constructor() { w.__rec = this; }
      start() { this.running = true; this.results = []; }
      stop() { this.running = false; setTimeout(() => this.onend?.(), 0); }
      abort() { this.stop(); }
    }
    w.SpeechRecognition = FakeRecognition;
    w.webkitSpeechRecognition = FakeRecognition;
    w.__say = (text: string, isFinal: boolean) => {
      const rec = w.__rec as FakeRecognition;
      if (!rec?.running) return false;
      const r = Object.assign([{ transcript: text }], { isFinal }) as R;
      const last = rec.results.at(-1);
      if (last && !last.isFinal) rec.results[rec.results.length - 1] = r; else rec.results.push(r);
      rec.onresult?.({ results: rec.results });
      return true;
    };

    class FakeUtterance { text: string; lang = ''; voice: unknown = null; onend: (() => void) | null = null; onerror: (() => void) | null = null; constructor(t: string) { this.text = t; } }
    let current: FakeUtterance | null = null;
    const synth = {
      speak(u: FakeUtterance) {
        spoken.push({ text: u.text, at: performance.now() });
        current = u;
        // Each sentence "takes" __sentenceMs (150 ms unless a test says otherwise).
        setTimeout(() => { if (current === u) { current = null; u.onend?.(); } }, (w.__sentenceMs as number) ?? 150);
      },
      cancel() { w.__cancels = (w.__cancels as number) + 1; current = null; },
      getVoices() { return [{ name: 'Google US English', lang: 'en-US' }]; },
      addEventListener() {}, removeEventListener() {},
    };
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
    w.SpeechSynthesisUtterance = FakeUtterance;

    const origSend = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data: string | ArrayBufferLike | Blob | ArrayBufferView) {
      if (typeof data === 'string') {
        try {
          const m = JSON.parse(data) as { type?: string; text?: string; channel?: string };
          if (m.type === 'user_text') sentAt.push({ text: m.text ?? '', channel: m.channel ?? '', at: performance.now() });
        } catch { /* not ours */ }
      }
      return origSend.call(this, data);
    };
  });
}

async function login(page: Page) {
  await page.goto('/');
  await page.fill('input[type=password]', 'e2e-pass');
  await page.keyboard.press('Enter');
  await expect(page.getByPlaceholder(/message/i)).toBeEnabled();
}

const spoken = (page: Page) => page.evaluate(() => (window as unknown as { __spoken: { text: string; at: number }[] }).__spoken);

test('voice: transcript -> /ws -> router answer is spoken in under 1 s', async ({ page }) => {
  await mockSpeech(page);
  await login(page);
  await page.getByRole('button', { name: 'Start listening' }).click();
  await expect(page.locator('[data-state=listening]').first()).toBeVisible();

  await page.evaluate(() => { const say = (window as unknown as { __say: (t: string, f: boolean) => boolean }).__say; say('what is', false); say("what's running", true); });
  await expect(page.getByTestId('caption')).toHaveText("what's running");

  await expect.poll(async () => (await spoken(page)).length, { timeout: 5000 }).toBeGreaterThan(0);
  const { sent, said } = await page.evaluate(() => {
    const w = window as unknown as { __sent: { text: string; channel: string; at: number }[]; __spoken: { text: string; at: number }[] };
    return { sent: w.__sent, said: w.__spoken };
  });
  expect(sent).toEqual([expect.objectContaining({ text: "what's running", channel: 'voice' })]);
  expect(said[0]?.text).toBe('You have 1 project.');
  const latency = (said[0]?.at ?? Infinity) - (sent[0]?.at ?? 0);
  expect(latency).toBeLessThan(1000);
  await expect.poll(async () => (await spoken(page)).map((s) => s.text)).toEqual(['You have 1 project.', 'Retina.ai is stopped.']);
  // It also lands in the chat history.
  await expect(page.getByText('You have 1 project. Retina.ai is stopped.').last()).toBeVisible();
});

test('voice: a filler-only transcript is never sent', async ({ page }) => {
  await mockSpeech(page);
  await login(page);
  await page.getByRole('button', { name: 'Start listening' }).click();
  await page.evaluate(() => (window as unknown as { __say: (t: string, f: boolean) => boolean }).__say('um', true));
  await page.waitForTimeout(2600);
  expect(await page.evaluate(() => (window as unknown as { __sent: unknown[] }).__sent)).toEqual([]);
});

test('voice: updates are spoken when the mic is on, and tapping the orb stops speech', async ({ page, request }) => {
  await mockSpeech(page);
  await login(page);
  await page.getByRole('button', { name: 'Start listening' }).click();
  await request.post('/e2e/update', { data: { kind: 'done', text: 'All tests pass. Details follow.' } });
  await expect.poll(async () => (await spoken(page)).map((s) => s.text)).toContain('Retina.ai finished.');

  // Long reply, then tap: speech stops at once.
  await page.evaluate(() => { (window as unknown as { __sentenceMs: number }).__sentenceMs = 20_000; });
  await page.evaluate(() => { const say = (window as unknown as { __say: (t: string, f: boolean) => boolean }).__say; say("what's running", true); });
  await expect.poll(async () => (await spoken(page)).map((s) => s.text)).toContain('You have 1 project.');
  await page.getByRole('button', { name: 'Stop speaking' }).click();
  expect(await page.evaluate(() => (window as unknown as { __cancels: number }).__cancels)).toBeGreaterThan(0);
  await expect(page.getByRole('button', { name: 'Stop listening' })).toBeVisible();
});

test('voice: Firefox without SpeechRecognition hides the orb and keeps the type box', async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    delete w.SpeechRecognition; delete w.webkitSpeechRecognition;
    Object.defineProperty(window, 'webkitSpeechRecognition', { value: undefined, configurable: true });
    Object.defineProperty(window, 'SpeechRecognition', { value: undefined, configurable: true });
  });
  await login(page);
  await expect(page.getByRole('button', { name: 'Start listening' })).toHaveCount(0);
  await expect(page.getByText(/Voice needs Chrome or Safari/)).toBeVisible();
  await expect(page.getByPlaceholder(/message/i)).toBeVisible();
});
