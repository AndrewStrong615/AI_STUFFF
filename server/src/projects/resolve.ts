/**
 * Section 6: resolve a spoken project name ("the eye project", "retna") to a project.
 * Pure: no DB access. The caller passes the project list.
 */
import Fuse from 'fuse.js';
import type { ProjectRef, ResolveResult } from '../router/types.js';

const DROP_WORDS = new Set(['project', 'the', 'app', 'my']);

/** Lowercase, drop .ai/.com, strip punctuation, drop "project", "the", "app", "my". */
export function normalizeName(s: string): string {
  return s
    .toLowerCase()
    .replace(/\.(?:ai|com)\b/g, ' ')
    .replace(/['’]s\b/g, '')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((w) => w && !DROP_WORDS.has(w))
    .join(' ');
}

const FUSE_THRESHOLD = 0.4;
const SINGLE_HIT_MAX = 0.25;
const CLEAR_WINNER_GAP = 0.15;

export function resolveProject(query: string, projects: ProjectRef[]): ResolveResult {
  const q = normalizeName(query);
  if (!q || projects.length === 0) return { status: 'not_found' };

  const entries = projects.flatMap((project) =>
    [project.name, ...project.aliases]
      .map((label) => ({ project, text: normalizeName(label) }))
      .filter((e) => e.text),
  );

  // Exact name or alias wins. Also accept the slug spelled out.
  const exact = projects.filter(
    (p) => entries.some((e) => e.project === p && e.text === q) || normalizeName(p.slug) === q,
  );
  const [onlyExact] = exact;
  if (exact.length === 1 && onlyExact) return { status: 'found', project: onlyExact };
  if (exact.length > 1) return { status: 'ambiguous', candidates: exact.slice(0, 3) };

  const fuse = new Fuse(entries, {
    keys: ['text'],
    threshold: FUSE_THRESHOLD,
    includeScore: true,
    ignoreLocation: true,
  });

  // Best score per project, best first.
  const best = new Map<ProjectRef, number>();
  for (const hit of fuse.search(q)) {
    const score = hit.score ?? 1;
    const prev = best.get(hit.item.project);
    if (prev === undefined || score < prev) best.set(hit.item.project, score);
  }
  const ranked = [...best.entries()].sort((a, b) => a[1] - b[1]);

  const [first, second] = ranked;
  if (!first) return { status: 'not_found' };
  if (!second) {
    return first[1] < SINGLE_HIT_MAX
      ? { status: 'found', project: first[0] }
      : { status: 'ambiguous', candidates: [first[0]] };
  }
  if (second[1] - first[1] >= CLEAR_WINNER_GAP) return { status: 'found', project: first[0] };
  return { status: 'ambiguous', candidates: ranked.slice(0, 3).map(([p]) => p) };
}
