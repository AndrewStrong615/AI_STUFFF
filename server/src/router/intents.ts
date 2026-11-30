/**
 * Section 6: the router's intent matcher. Pure: text in, IntentMatch out.
 * An ordered list of rules; the first rule that matches wins. Anything that matches
 * nothing returns null and goes to the brain.
 *
 * Project slots are returned raw ("the eye project"); resolve.ts turns them into projects.
 */
import type { IntentMatch, IntentName } from './types.js';

type Rule = { intent: IntentName; match: (text: string) => Omit<IntentMatch, 'intent'> | null };

// ---------- small helpers ----------

const APOS = "['’]";
const WHATS = `(?:what${APOS}?s|what is)`;
const HOWS = `(?:how${APOS}?s|how is)`;

/** Words that can sit in a project slot but are never a project ("tell me a joke", "stop talking"). */
const NOT_A_PROJECT = new Set([
  'me', 'us', 'you', 'yourself', 'him', 'her', 'them', 'it', 'that', 'this', 'these', 'those',
  'i', 'we', 'they', 'he', 'she', 'everyone', 'everybody', 'anyone', 'someone', 'everything',
  'things', 'life', 'a', 'an', 'some', 'fun', 'talking', 'speaking', 'there', 'now', 'here',
]);

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5,
  '1st': 1, '2nd': 2, '3rd': 3, '4th': 4, '5th': 5,
  a: 1, an: 1, half: 0.5,
};

function toNumber(word: string): number | undefined {
  const w = word.toLowerCase();
  if (/^\d+(?:\.\d+)?$/.test(w)) return Number(w);
  return NUMBER_WORDS[w];
}

/** Trim, collapse spaces, drop wake words, "please" and trailing punctuation. Keeps case. */
export function cleanText(text: string): string {
  let t = text.replace(/\s+/g, ' ').trim();
  t = t.replace(/^(?:(?:hey|ok|okay|hi)\s+)?jarvis\b[,.!]?\s*/i, '');
  t = t.replace(/[.!?\s]+$/, '');
  t = t.replace(/^please[,]?\s+/i, '');
  t = t.replace(/[\s,]+please$/i, '');
  t = t.replace(/[.!?,\s]+$/, '');
  return t.trim();
}

function tidy(s: string): string {
  return s
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.:;!?])/g, '$1')
    .replace(/^[\s,.:;-]+|[\s,:;-]+$/g, '')
    .trim();
}

/** A usable project slot: not empty, not a pronoun, not absurdly long. */
function projectSlot(raw: string | undefined): string | null {
  if (!raw) return null;
  const p = tidy(raw);
  if (!p) return null;
  if (NOT_A_PROJECT.has(p.toLowerCase())) return null;
  if (p.split(' ').length > 5) return null;
  return p;
}

interface Modifiers {
  text: string;
  override: boolean;
  overnight: boolean;
  useOpus: boolean;
}

/** Pull "override", "tonight"/"overnight" and "use Opus" out of a task sentence. */
function extractModifiers(text: string): Modifiers {
  let t = text;
  let override = false;
  let overnight = false;
  let useOpus = false;
  t = t.replace(/[,]?\s*\b(?:and\s+)?(?:use|using|with|on)\s+opus\b/gi, () => {
    useOpus = true;
    return ' ';
  });
  t = t.replace(/[,]?\s*\boverride\b[,]?/gi, () => {
    override = true;
    return ' ';
  });
  t = t.replace(/[,]?\s*\b(?:tonight|overnight)\b[,]?/gi, () => {
    overnight = true;
    return ' ';
  });
  return { text: t.replace(/\s+/g, ' ').trim(), override, overnight, useOpus };
}

function taskFields(m: Modifiers, project: string, task: string | undefined): Omit<IntentMatch, 'intent'> | null {
  const cleanTask = tidy(task ?? '');
  if (!cleanTask) return null;
  const out: Omit<IntentMatch, 'intent'> = { project, task: cleanTask };
  if (m.override) out.override = true;
  if (m.overnight) out.overnight = true;
  if (m.useOpus) out.useOpus = true;
  return out;
}

// ---------- approve / deny choice ----------

const CHOICE_WORD = '(\\d+|one|two|three|four|five|first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th)';
const CHOICE = `(?:[,\\s]+(?:(?:number|no\\.?|#)\\s*${CHOICE_WORD}|(?:the\\s+)?${CHOICE_WORD}(?:\\s+one)?))?`;

function choiceFrom(m: RegExpMatchArray, first: number): Omit<IntentMatch, 'intent'> {
  const word = m[first] ?? m[first + 1];
  if (!word) return {};
  const n = toNumber(word);
  return n && Number.isInteger(n) && n >= 1 ? { choice: n } : {};
}

const APPROVE_WORDS =
  "(?:yes|yeah|yep|yup|sure|ok|okay|allow(?: it| that)?|approve(?: it| that)?|go ahead|do it|go for it|accept(?: it)?)";
const DENY_WORDS =
  `(?:no|nope|nah|deny(?: it| that)?|don${APOS}?t(?: allow it| do it)?|do not|reject(?: it| that)?|refuse(?: it)?|block it)`;

const approveRe = new RegExp(`^${APPROVE_WORDS}${CHOICE}$`, 'i');
const approveBareChoiceRe = new RegExp(`^(?:the\\s+)?${CHOICE_WORD}\\s+one$`, 'i');
const denyRe = new RegExp(`^${DENY_WORDS}${CHOICE}$`, 'i');

// ---------- mute ----------

const DURATION =
  '(?:\\s+for\\s+(?:(an?|half an?|\\d+(?:\\.\\d+)?|one|two|three|four|five|six|ten|fifteen|twenty|thirty|forty five|ninety)\\s+)?(minutes?|mins?|hours?|hrs?|h|m)|\\s+for\\s+(half an hour))?';
const MUTE_OBJECT = '(?:\\s+(?:all\\s+)?(?:the\\s+)?(?:updates|notifications|alerts|reports))';
const muteRe = new RegExp(
  `^(?:(?:mute|silence)${MUTE_OBJECT}?|pause${MUTE_OBJECT})${DURATION}$|` +
    `^(?:be quiet|quiet)${DURATION}$`,
  'i',
);
const unmuteRe = new RegExp(
  `^(?:unmute(?:${MUTE_OBJECT}|\\s+(?:yourself|jarvis))?|resume${MUTE_OBJECT}|turn${MUTE_OBJECT}\\s+back on)$`,
  'i',
);

const SPOKEN_MINUTES: Record<string, number> = {
  fifteen: 15, twenty: 20, thirty: 30, 'forty five': 45, ninety: 90,
};

function muteMinutes(m: RegExpMatchArray): number {
  // groups: 1 amount, 2 unit, 3 "half an hour" (first alternative); 4,5,6 same for "be quiet"
  const amount = m[1] ?? m[4];
  const unit = m[2] ?? m[5];
  const halfHour = m[3] ?? m[6];
  if (halfHour) return 30;
  if (!unit) return 60;
  const a = amount?.toLowerCase();
  let n: number;
  if (!a) n = 1;
  else if (a.startsWith('half')) n = 0.5;
  else n = SPOKEN_MINUTES[a] ?? toNumber(a) ?? 1;
  const isHours = /^h/i.test(unit);
  return Math.round(isHours ? n * 60 : n);
}

// ---------- rules, in order ----------

const RULES: Rule[] = [
  {
    intent: 'repeat',
    match: (t) =>
      /^(?:(?:can|could) you\s+)?(?:say that again|say it again|repeat(?: that| it| yourself| the last thing)?|come again|what did you (?:just )?say|pardon(?: me)?|sorry what was that)$/i.test(t)
        ? {}
        : null,
  },
  {
    intent: 'approve',
    match: (t) => {
      const m = t.match(approveRe);
      if (m) return choiceFrom(m, 1);
      const b = t.match(approveBareChoiceRe);
      if (b) return choiceFrom(b, 1);
      return null;
    },
  },
  {
    intent: 'deny',
    match: (t) => {
      const m = t.match(denyRe);
      return m ? choiceFrom(m, 1) : null;
    },
  },
  {
    intent: 'mute',
    match: (t) => {
      if (unmuteRe.test(t)) return { minutes: 0 };
      const m = t.match(muteRe);
      return m ? { minutes: muteMinutes(m) } : null;
    },
  },
  {
    intent: 'usage',
    match: (t) =>
      new RegExp(
        '^(?:' +
          [
            'usage',
            '(?:check|show|show me|tell me) (?:my |the )?usage',
            `${WHATS} (?:my|the) (?:usage|quota|limit|guard mode|mode)`,
            `${HOWS} my (?:usage|quota)(?: looking)?`,
            'how much (?:usage|quota|claude) (?:do i have|have i got|is left|have i used|do i have left)(?: left)?',
            'what mode are you in',
            'which mode are you in',
            'what guard mode are you in',
            'how close am i to (?:my|the) limits?',
          ].join('|') +
          ')$',
        'i',
      ).test(t)
        ? {}
        : null,
  },
  {
    intent: 'list',
    match: (t) =>
      new RegExp(
        '^(?:' +
          [
            'what are my projects',
            `${WHATS} running(?: right now| now)?`,
            'what projects do i have',
            '(?:list|show|show me)(?: all)? (?:my |the )?(?:projects|sessions)',
            'what sessions are (?:running|open)',
            `${WHATS} going on`,
            'which projects are running',
          ].join('|') +
          ')$',
        'i',
      ).test(t)
        ? {}
        : null,
  },
  {
    intent: 'cloud',
    match: (t) => {
      const mods = extractModifiers(t);
      const m = mods.text.match(
        /^(?:start|run|launch|kick off|begin|open)\s+(?:a\s+|an?\s+new\s+)?cloud\s+(?:task|session|job)\s+(?:on|for|in)\s+(.+?)(?:\s*:\s*|\s*,\s*|\s+to\s+)(.+)$/i,
      );
      if (!m) return null;
      const project = projectSlot(m[1]);
      return project ? taskFields(mods, project, m[2]) : null;
    },
  },
  {
    intent: 'redirect',
    match: (t) => {
      const mods = extractModifiers(t);
      const s = mods.text;
      // "tell Retina to stop and fix the tests"
      let m = s.match(/^(?:tell|ask|have|get)\s+(.+?)\s+to\s+stop\s+(?:and|then)\s+(?:instead\s+)?(.+)$/i);
      if (m) {
        const project = projectSlot(m[1]);
        return project ? taskFields(mods, project, m[2]?.replace(/\s+instead$/i, '')) : null;
      }
      // "stop Retina and have it fix the tests"
      m = s.match(/^(?:stop|cancel)\s+(.+?)\s+and\s+(?:have it|tell it to|make it|get it to|ask it to)\s+(.+)$/i);
      if (m) {
        const project = projectSlot(m[1]);
        return project ? taskFields(mods, project, m[2]) : null;
      }
      // "tell Retina to fix the tests instead"
      m = s.match(/^(?:actually[,]?\s+)?(?:tell|ask|get)\s+(.+?)\s+to\s+(.+?)[,]?\s+instead$/i);
      if (m) {
        const project = projectSlot(m[1]);
        return project ? taskFields(mods, project, m[2]) : null;
      }
      m = s.match(/^(?:actually[,]?\s+)?have\s+((?:the\s+)?[\w.'-]+(?:\s+(?:project|app))?)\s+(.+?)[,]?\s+instead$/i);
      if (m) {
        const project = projectSlot(m[1]);
        return project ? taskFields(mods, project, m[2]) : null;
      }
      return null;
    },
  },
  {
    intent: 'stop',
    match: (t) => {
      let m = t.match(/^(?:stop|cancel|kill|halt|abort|end)\s+(?:work on\s+|working on\s+)?(.+)$/i);
      if (!m) m = t.match(/^(?:tell|ask|have)\s+(.+?)\s+to\s+stop$/i);
      if (!m) return null;
      const project = projectSlot(m[1]);
      if (!project) return null;
      // "stop and think", "stop it now", "cancel my subscription to X"
      if (/^(?:and|to|my|your|being|doing|the music)\b/i.test(project)) return null;
      return { project };
    },
  },
  {
    intent: 'send',
    match: (t) => {
      const mods = extractModifiers(t);
      const s = mods.text.replace(/^(?:can|could|would) you\s+/i, '');
      let m = s.match(/^(?:tell|ask|get)\s+(.+?)(?:\s+to\s+|\s*:\s*)(.+)$/i);
      if (!m) m = s.match(/^have\s+((?:the\s+)?[\w.'-]+(?:\s+(?:project|app))?)\s+(.+)$/i);
      if (!m) return null;
      const project = projectSlot(m[1]);
      if (!project) return null;
      // "ask Retina to" with nothing useful after it, or "tell X to" questions about X.
      return taskFields(mods, project, m[2]);
    },
  },
  {
    intent: 'result',
    match: (t) => {
      const patterns = [
        new RegExp(`^(?:read(?: me)?|give me|show(?: me)?|tell me|get(?: me)?|${WHATS})\\s+(.+?)${APOS}s?\\s+(?:last\\s+)?(?:summary|result|results|report|pr|pull request)$`, 'i'),
        new RegExp(`^(.+?)${APOS}s?\\s+(?:last\\s+)?(?:summary|result|results)$`, 'i'),
        /^what did\s+(.+?)\s+(?:do|finish|get done|change|make|build)(?:\s+last time|\s+in the end)?$/i,
        /^(?:read(?: me)?|give me)\s+the\s+(?:summary|result|results)\s+(?:for|from|of)\s+(.+)$/i,
      ];
      for (const re of patterns) {
        const m = t.match(re);
        if (m) {
          const project = projectSlot(m[1]);
          return project ? { project } : null;
        }
      }
      return null;
    },
  },
  {
    intent: 'status',
    match: (t) => {
      const patterns = [
        new RegExp(`^${WHATS}\\s+(.+?)\\s+(?:doing|up to|working on)(?: right now| now)?$`, 'i'),
        new RegExp(`^${HOWS}\\s+(.+?)(?:\\s+(?:doing|going|coming along|getting on))?$`, 'i'),
        new RegExp(`^(?:${WHATS}\\s+)?(?:the\\s+)?status\\s+(?:of|on|for)\\s+(.+)$`, 'i'),
        /^(?:check on|check in on|status)\s+(.+)$/i,
        /^(.+?)\s+status$/i,
        /^is\s+(.+?)\s+(?:done|finished|busy|working|still working|stuck)(?: yet)?$/i,
      ];
      for (const re of patterns) {
        const m = t.match(re);
        if (m) {
          const project = projectSlot(m[1]);
          if (!project) return null;
          // "how's your day", "how is the weather", "what's my usage" are not projects
          if (/^(?:your|my|how|what|why|when|where|who|do|does|can|i)\b/i.test(project)) return null;
          // "is the cloud task on Retina done" is a question about something else
          if (/\s(?:on|about|with|for|in|at|to)\s/i.test(` ${project} `)) return null;
          if (/^(?:going|it going|the weather|the time)$/i.test(project)) return null;
          return { project };
        }
      }
      return null;
    },
  },
];

/** Section 6: match one of the 12 router intents, or null to hand the message to the brain. */
export function matchIntent(text: string): IntentMatch | null {
  const t = cleanText(text);
  if (!t) return null;
  for (const rule of RULES) {
    const fields = rule.match(t);
    if (fields) return { intent: rule.intent, ...fields };
  }
  return null;
}

/** The rule order, exported for tests and docs. */
export const INTENT_ORDER: IntentName[] = RULES.map((r) => r.intent);
