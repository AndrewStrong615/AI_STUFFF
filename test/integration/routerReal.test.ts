import { describe, it, expect } from 'vitest';
import { makeTestApp, seedProjects } from '../helpers.js';
import { matchIntent } from '../../server/src/router/intents.js';
import { resolveProject } from '../../server/src/projects/resolve.js';

/** Phase 1 gate with the real matcher + resolver: intents 1–12 never reach the brain (R21). */
const PHRASES = [
  "what's running", 'what are my projects',
  "what's Retina doing", "how's the eye project",
  'tell Retina to add setup steps to the README', 'have Retina write tests override',
  'tell Retina to stop and work on tests instead',
  'stop Retina', 'cancel Retina',
  'yes', 'allow it', 'no', 'deny',
  "read me Retina's summary", 'what did Retina do',
  'how much usage do I have', 'what mode are you in',
  'mute updates for 30 minutes', 'unmute',
  'start a cloud task on Retina: fix the flaky test',
  'say that again', 'repeat',
];

describe('router with real intents', () => {
  it('every intent phrase is handled with zero brain calls', async () => {
    const t = await makeTestApp({ matchIntent, resolveProject });
    seedProjects(t.app);
    for (const p of PHRASES) {
      const r = await t.app.core.router.route(p);
      expect(r.handled, p).toBe(true);
      await t.app.core.handleUserText(p, 'voice');
    }
    expect(t.brain.calls).toBe(0);
  });

  it('"the eye project" resolves to Retina.ai and open questions go to the brain', async () => {
    const t = await makeTestApp({ matchIntent, resolveProject });
    seedProjects(t.app);
    expect(await t.app.core.router.route("what's the eye project doing")).toMatchObject({ handled: true, text: "Retina.ai hasn't reported anything yet." });
    await t.app.core.handleUserText('what should I build next for Retina?', 'text');
    expect(t.brain.calls).toBe(1);
  });
});
