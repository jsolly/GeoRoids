import { readFile } from 'node:fs/promises';

// Helpers for the field manual scenarios.

/** The title and summary an editor wrote in an article's front matter. */
export async function article(id: string): Promise<{ title: string; summary: string }> {
  const source = await readFile(new URL(`../../content/wiki/${id}.md`, import.meta.url), 'utf8');
  const field = (name: string) => {
    const value = new RegExp(`^${name}: (.+)$`, 'mu').exec(source)?.[1];
    if (value === undefined) {
      throw new Error(`content/wiki/${id}.md has no ${name}`);
    }
    return value.trim();
  };
  return { title: field('title'), summary: field('summary') };
}
