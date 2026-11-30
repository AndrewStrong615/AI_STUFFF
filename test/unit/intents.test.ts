import { describe, it, expect } from 'vitest';
import { matchIntent, INTENT_ORDER } from '../../server/src/router/intents.js';
import type { IntentMatch, IntentName } from '../../server/src/router/types.js';

type Case = [text: string, expected?: Partial<IntentMatch>];

/** Section 6: 5 phrasings that match and 5 near-misses (→ null, i.e. the brain) per intent. */
const CASES: Record<IntentName, { match: Case[]; nearMiss: string[] }> = {
  list: {
    match: [
      ['what are my projects'],
      ["what's running"],
      ['What projects do I have?'],
      ['list my projects'],
      ['show me all sessions'],
    ],
    nearMiss: [
      'what are projects for',
      'how do I add a project',
      'list my groceries',
      'delete my projects',
      "what's running on port 8080",
    ],
  },
  status: {
    match: [
      ["what's Retina doing", { project: 'Retina' }],
      ["how's Retina", { project: 'Retina' }],
      ['how is the eye project doing?', { project: 'the eye project' }],
      ["what's the status of SAT Prep", { project: 'SAT Prep' }],
      ['is Retina done yet', { project: 'Retina' }],
    ],
    nearMiss: [
      "how's it going",
      'how are you',
      'what are you doing',
      "how's your day",
      'how do I check status',
    ],
  },
  send: {
    match: [
      ['tell Retina to fix the login bug', { project: 'Retina', task: 'fix the login bug' }],
      ['have Retina add dark mode', { project: 'Retina', task: 'add dark mode' }],
      ['ask the eye project to write tests for the parser', { project: 'the eye project', task: 'write tests for the parser' }],
      ['tell Retina tonight to write tests for the parser', { project: 'Retina', task: 'write tests for the parser', overnight: true }],
      ['tell Retina to refactor the API, override, use Opus', { project: 'Retina', task: 'refactor the API', override: true, useOpus: true }],
    ],
    nearMiss: [
      'tell me a joke',
      'tell me about Retina',
      'what should I tell Retina',
      'I told Retina to fix it',
      'have a good night',
    ],
  },
  redirect: {
    match: [
      ['tell Retina to stop and fix the tests', { project: 'Retina', task: 'fix the tests' }],
      ['tell Retina to fix the tests instead', { project: 'Retina', task: 'fix the tests' }],
      ['ask SAT Prep to stop and update the README', { project: 'SAT Prep', task: 'update the README' }],
      ['have Retina work on the docs instead', { project: 'Retina', task: 'work on the docs' }],
      ['stop Retina and have it ship the login page overnight', { project: 'Retina', task: 'ship the login page', overnight: true }],
    ],
    nearMiss: [
      'tell me to stop and think',
      'why did Retina stop',
      'should I use React instead',
      'I want tea instead',
      'stop and think about it',
    ],
  },
  stop: {
    match: [
      ['stop Retina', { project: 'Retina' }],
      ['cancel Retina', { project: 'Retina' }],
      ['stop the eye project', { project: 'the eye project' }],
      ['tell Retina to stop', { project: 'Retina' }],
      ['kill work on SAT Prep', { project: 'SAT Prep' }],
    ],
    nearMiss: ['stop', 'stop talking', "don't stop Retina", 'how do I stop Retina', 'when will Retina stop'],
  },
  approve: {
    match: [
      ['yes', {}],
      ['allow it', {}],
      ['go ahead', {}],
      ['yes 2', { choice: 2 }],
      ['the first one', { choice: 1 }],
    ],
    nearMiss: [
      'yes but tell me more first',
      'yes I think so, what about the tests',
      'say yes',
      'yesterday was fine',
      'the first one was better',
    ],
  },
  deny: {
    match: [
      ['no', {}],
      ['deny', {}],
      ["don't", {}],
      ['deny number 1', { choice: 1 }],
      ['nope, the second one', { choice: 2 }],
    ],
    nearMiss: ['no problem', "I don't know", 'nobody knows', "don't worry about it", 'deny that I said it'],
  },
  result: {
    match: [
      ["read me Retina's summary", { project: 'Retina' }],
      ['what did Retina do', { project: 'Retina' }],
      ["Retina's summary", { project: 'Retina' }],
      ["show me the eye project's PR", { project: 'the eye project' }],
      ['read me the summary for SAT Prep', { project: 'SAT Prep' }],
    ],
    nearMiss: ['what did you do', 'read me a story', 'what did I do yesterday', 'what does Retina do', 'summarize this article'],
  },
  usage: {
    match: [
      ['how much usage do I have'],
      ['what mode are you in'],
      ["what's my usage"],
      ['usage'],
      ['how close am I to my limit'],
    ],
    nearMiss: [
      'how do I reduce usage',
      'what mode should I use',
      'explain the usage modes',
      'how much does Claude cost',
      'what is the usage of semicolons',
    ],
  },
  mute: {
    match: [
      ['mute updates for 30 minutes', { minutes: 30 }],
      ['unmute', { minutes: 0 }],
      ['mute', { minutes: 60 }],
      ['mute for 2 hours', { minutes: 120 }],
      ['be quiet for half an hour', { minutes: 30 }],
    ],
    nearMiss: ['mute the tv', 'how do I mute updates', "don't mute updates", 'unmute me on zoom', 'is mute on'],
  },
  cloud: {
    match: [
      ['start a cloud task on Retina: fix the flaky test', { project: 'Retina', task: 'fix the flaky test' }],
      ['run a cloud task for SAT Prep to add a quiz page', { project: 'SAT Prep', task: 'add a quiz page' }],
      ['launch a cloud session on the eye project: write docs', { project: 'the eye project', task: 'write docs' }],
      ['kick off a cloud task in Retina, bump dependencies', { project: 'Retina', task: 'bump dependencies' }],
      ['start a cloud task on Retina: port to Vite, use Opus', { project: 'Retina', task: 'port to Vite', useOpus: true }],
    ],
    nearMiss: [
      'what is a cloud task',
      'start a cloud task',
      'is the cloud task on Retina done',
      'tell me about cloud tasks',
      'how do cloud tasks work',
    ],
  },
  repeat: {
    match: [['say that again'], ['repeat'], ['come again?'], ['what did you say'], ['can you repeat that']],
    nearMiss: ['repeat after me hello', 'say hello again', "don't repeat that", 'repeat the last task on Retina', 'what did you say about Retina'],
  },
};

describe('matchIntent (Section 6)', () => {
  it('covers all 12 intents', () => {
    expect(Object.keys(CASES).sort()).toEqual([...new Set(INTENT_ORDER)].sort());
    expect(Object.keys(CASES)).toHaveLength(12);
  });

  for (const [intent, { match, nearMiss }] of Object.entries(CASES) as [IntentName, (typeof CASES)[IntentName]][]) {
    describe(intent, () => {
      it('has 5 matches and 5 near-misses', () => {
        expect(match).toHaveLength(5);
        expect(nearMiss).toHaveLength(5);
      });
      for (const [text, expected] of match) {
        it(`matches: ${text}`, () => {
          const m = matchIntent(text);
          expect(m?.intent).toBe(intent);
          if (expected) expect(m).toMatchObject(expected);
        });
      }
      for (const text of nearMiss) {
        it(`falls through: ${text}`, () => {
          expect(matchIntent(text)).toBeNull();
        });
      }
    });
  }

  it('redirect wins over send', () => {
    expect(matchIntent('tell Retina to stop and write docs')?.intent).toBe('redirect');
    expect(matchIntent('tell Retina to write docs instead')?.intent).toBe('redirect');
  });

  it('send strips modifiers and leaves them off when absent', () => {
    expect(matchIntent('tell Retina to fix it')).toEqual({ intent: 'send', project: 'Retina', task: 'fix it' });
    expect(matchIntent('tell Retina overnight to clean up the CSS')).toEqual({
      intent: 'send', project: 'Retina', task: 'clean up the CSS', overnight: true,
    });
  });

  it('ignores wake words, please and trailing punctuation', () => {
    expect(matchIntent('Hey Jarvis, stop Retina please.')).toEqual({ intent: 'stop', project: 'Retina' });
  });

  it('mute parses spoken durations', () => {
    expect(matchIntent('mute for an hour')?.minutes).toBe(60);
    expect(matchIntent('silence notifications for 15 min')?.minutes).toBe(15);
  });

  it('empty text goes to the brain', () => {
    expect(matchIntent('   ')).toBeNull();
  });
});
