import { describe, it, expect } from 'vitest';
import { resolveProject, normalizeName } from '../../server/src/projects/resolve.js';
import type { ProjectRef } from '../../server/src/router/types.js';

const retina: ProjectRef = { slug: 'retina', name: 'Retina.ai', aliases: ['eye'] };
const satPrep: ProjectRef = { slug: 'sat-prep', name: 'SAT Prep', aliases: [] };
const satVocab: ProjectRef = { slug: 'sat-vocab', name: 'SAT Vocab', aliases: [] };
const dive: ProjectRef = { slug: 'dive', name: 'Dive Log', aliases: ['scuba'] };
const all = [retina, satPrep, satVocab, dive];

describe('normalizeName', () => {
  it('lowercases, strips punctuation, drops filler words and .ai/.com', () => {
    expect(normalizeName('The Eye Project!')).toBe('eye');
    expect(normalizeName('Retina.ai')).toBe('retina');
    expect(normalizeName('my shop.com app')).toBe('shop');
  });
});

describe('resolveProject (Section 6)', () => {
  it('"eye project" → Retina.ai via alias', () => {
    expect(resolveProject('eye project', all)).toEqual({ status: 'found', project: retina });
  });
  it('"retna" → Retina.ai via fuzzy match', () => {
    expect(resolveProject('retna', all)).toEqual({ status: 'found', project: retina });
  });
  it('"sat" with two SAT projects → ambiguous', () => {
    const r = resolveProject('sat', all);
    expect(r.status).toBe('ambiguous');
    if (r.status === 'ambiguous') {
      expect(r.candidates).toHaveLength(2);
      expect(r.candidates).toEqual(expect.arrayContaining([satPrep, satVocab]));
    }
  });
  it('exact name wins over fuzzy', () => {
    expect(resolveProject('the SAT prep project', all)).toEqual({ status: 'found', project: satPrep });
    expect(resolveProject('Retina', all)).toEqual({ status: 'found', project: retina });
  });
  it('unknown names are not found', () => {
    expect(resolveProject('weather station', all)).toEqual({ status: 'not_found' });
    expect(resolveProject('the project', all)).toEqual({ status: 'not_found' });
    expect(resolveProject('retina', [])).toEqual({ status: 'not_found' });
  });
  it('ambiguous returns at most 3 candidates, best first', () => {
    const many: ProjectRef[] = ['Sat One', 'Sat Two', 'Sat Three', 'Sat Four'].map((name, i) => ({
      slug: `s${i}`, name, aliases: [],
    }));
    const r = resolveProject('sat', many);
    expect(r.status).toBe('ambiguous');
    if (r.status === 'ambiguous') expect(r.candidates).toHaveLength(3);
  });
});
