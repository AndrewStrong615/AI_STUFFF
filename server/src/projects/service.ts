import type { DB } from '../db/db.js';
import type { ProjectRef } from '../router/types.js';

export interface ProjectRow extends ProjectRef {
  repo_url: string;
  created_at: string;
}

export function slugify(name: string): string {
  return name.toLowerCase().replace(/\.(ai|com)\b/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'project';
}

export class ProjectService {
  constructor(private readonly db: DB) {}

  list(): ProjectRow[] {
    const rows = this.db.prepare('SELECT * FROM projects ORDER BY name').all() as (Omit<ProjectRow, 'aliases'> & { aliases: string })[];
    return rows.map((r) => ({ ...r, aliases: JSON.parse(r.aliases) as string[] }));
  }
  get(slug: string): ProjectRow | undefined {
    return this.list().find((p) => p.slug === slug);
  }
  byName(name: string): ProjectRow | undefined {
    return this.list().find((p) => p.name.toLowerCase() === name.toLowerCase());
  }
  add(p: { name: string; repoUrl: string; aliases?: string[] }): ProjectRow {
    const slug = slugify(p.name);
    if (this.get(slug) || this.byName(p.name)) throw new Error(`project ${p.name} already exists`);
    this.db.prepare('INSERT INTO projects (slug, name, aliases, repo_url) VALUES (?, ?, ?, ?)')
      .run(slug, p.name, JSON.stringify(p.aliases ?? []), p.repoUrl);
    return this.get(slug)!;
  }
}
