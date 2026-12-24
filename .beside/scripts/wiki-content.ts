import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';
import MarkdownIt from 'markdown-it';
import { parse } from 'yaml';
import { isShipKitId, listShipKits } from '../shared/shipKits';
import type { WikiArticle } from '../src/wiki/article';
import { gameReference } from '../src/wiki/gameReference';
import { media } from '../src/wiki/media';

const markdown = new MarkdownIt({ html: false, linkify: false, typographer: false });
type Token = ReturnType<typeof markdown.parse>[number];
markdown.renderer.rules['table_open'] = () =>
  '<div class="table-scroll relative w-full overflow-x-auto" data-slot="table-container" role="region" aria-label="Article table" tabindex="0"><table data-slot="table" class="w-full caption-bottom text-sm">';
markdown.renderer.rules['table_close'] = () => '</table></div>';
// Match the committed shadcn-svelte table primitives; the named region is the only scroller.
const tableElements = [
  ['thead_open', 'table-header', '[&_tr]:border-b'],
  ['tbody_open', 'table-body', '[&_tr:last-child]:border-0'],
  [
    'tr_open',
    'table-row',
    'hover:bg-muted/50 data-[state=selected]:bg-muted border-b transition-colors has-aria-expanded:bg-muted/50',
  ],
  [
    'th_open',
    'table-head',
    'text-foreground h-10 px-2 text-left align-middle font-medium whitespace-nowrap [&:has([role=checkbox])]:pr-0',
  ],
  ['td_open', 'table-cell', 'p-2 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0'],
] as const;
for (const [rule, slot, classes] of tableElements) {
  markdown.renderer.rules[rule] = (tokens, index, options, _env, renderer) => {
    const token = tokens[index];
    if (!token) {
      throw new Error(`Missing Markdown table token at ${index}`);
    }
    token.attrSet('data-slot', slot);
    token.attrSet('class', classes);
    if (rule === 'th_open') {
      token.attrSet('scope', 'col');
    }
    return renderer.renderToken(tokens, index, options);
  };
}
const categories = new Set(['Start here', 'Ships', 'Systems', 'Arena', 'Combat']);
const reservedIds = new Set(['content', 'ships']);

function text(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`${field} must be nonempty text`);
  }
  return value.trim();
}

function strings(value: unknown, field: string): string[] {
  if (value === undefined || value === null) {
    return [];
  }
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    throw new Error(`${field} must be a list of text values`);
  }
  if (new Set(value).size !== value.length) {
    throw new Error(`${field} contains duplicates`);
  }
  return value;
}

function walk(tokens: Token[]): Token[] {
  return tokens.flatMap((token) => [token, ...walk(token.children ?? [])]);
}

const WIKI_ARTICLE_FILENAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*\.md$/u;
const WIKI_FRONTMATTER_PATTERN = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/u;
const WIKI_RELATED_ARTICLE_PATH_PATTERN = /^content\/wiki\/([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/u;
const WIKI_UPLOAD_IMAGE_PATTERN =
  /^\/wiki\/uploads\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(png|jpe?g|webp)$/u;
const EXTERNAL_OR_MAILTO_LINK_PATTERN = /^(https?:\/\/|mailto:)/u;
const WIKI_ARTICLE_ANCHOR_PATTERN = /^(?:\/wiki\/?)?#([a-z0-9-]+)$/u;
const CRLF_PATTERN = /\r\n/gu;
const MEDIA_SIGNATURES = [
  ['gif', [Buffer.from('GIF87a'), Buffer.from('GIF89a')]],
  ['png', [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])]],
] as const;

/** Compile trusted application code and untrusted editorial files at one boundary. */
export function readWikiArticles(root = process.cwd()): WikiArticle[] {
  const directory = resolve(root, 'content/wiki');
  const entries = readdirSync(directory, { withFileTypes: true });
  const drafts = entries.map((entry) => {
    if (!entry.isFile() || !WIKI_ARTICLE_FILENAME_PATTERN.test(entry.name)) {
      throw new Error(`Wiki articles must be flat Markdown files with stable slugs: ${entry.name}`);
    }
    const id = entry.name.slice(0, -3);
    if (reservedIds.has(id)) {
      throw new Error(`Reserved wiki ID: ${id}`);
    }
    const raw = readFileSync(resolve(directory, entry.name), 'utf8').replace(CRLF_PATTERN, '\n');
    const match = WIKI_FRONTMATTER_PATTERN.exec(raw);
    if (!match) {
      throw new Error(`${id}: expected YAML frontmatter and Markdown body`);
    }
    const data: unknown = parse(match[1] ?? '');
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error(`${id}: invalid frontmatter`);
    }
    const get = (key: string): unknown => Reflect.get(data, key);
    const title = text(get('title'), `${id}.title`);
    const category = text(get('category'), `${id}.category`);
    if (!categories.has(category)) {
      throw new Error(`${id}: unknown category ${category}`);
    }
    const summary = text(get('summary'), `${id}.summary`);
    const order = get('order');
    if (typeof order !== 'number' || !Number.isSafeInteger(order) || order < 0) {
      throw new Error(`${id}.order must be a nonnegative integer`);
    }
    const body = text(match[2], `${id}.body`);
    const related = strings(get('related'), `${id}.related`).map((path) => {
      const reference = WIKI_RELATED_ARTICLE_PATH_PATTERN.exec(path);
      if (!reference?.[1]) {
        throw new Error(`${id}: invalid related article path ${path}`);
      }
      return reference[1];
    });
    const placements: unknown = get('media') ?? [];
    if (!Array.isArray(placements)) {
      throw new Error(`${id}.media must be a list of demonstration placements`);
    }
    const byHeading = new Map<string, string>();
    const selected = new Set<string>();
    for (const placement of placements) {
      if (!placement || typeof placement !== 'object' || Array.isArray(placement)) {
        throw new Error(`${id}: each demonstration needs a demo and section heading`);
      }
      const name = text(Reflect.get(placement, 'demo'), `${id}.media.demo`);
      const heading = text(Reflect.get(placement, 'heading'), `${id}.media.heading`);
      if (!Object.hasOwn(media, name)) {
        throw new Error(`${id}: unknown demonstration ${name}`);
      }
      if (byHeading.has(heading) || selected.has(name)) {
        throw new Error(`${id}: duplicate demonstration or section placement`);
      }
      byHeading.set(heading, name);
      selected.add(name);
    }
    const tokens = markdown.parse(body, {});
    const flattened = walk(tokens);
    if (flattened.some((token) => token.type === 'heading_open' && token.tag === 'h1')) {
      throw new Error(`${id}: use Heading 2 or below; the title is already Heading 1`);
    }
    const groups: { heading?: string; tokens: Token[] }[] = [];
    for (let index = 0; index < tokens.length; index++) {
      const token = tokens[index];
      if (!token) {
        continue;
      }
      if (token.type === 'heading_open' && token.tag === 'h2' && token.level === 0) {
        const heading = tokens[index + 1]?.children
          ?.filter((child) => child.type === 'text' || child.type === 'code_inline')
          .map((child) => child.content)
          .join('');
        groups.push({ heading: heading ?? '', tokens: [] });
      }
      if (!groups.length) {
        groups.push({ tokens: [] });
      }
      groups[groups.length - 1]?.tokens.push(token);
    }
    for (const heading of byHeading.keys()) {
      if (groups.filter((group) => group.heading === heading).length !== 1) {
        throw new Error(
          `${id}: demonstration heading must match exactly one Heading 2: ${heading}`
        );
      }
    }
    const demonstrations: string[] = [];
    const bodyHtml = groups
      .map((group, index) => {
        const headingId = `${id}-section-${index}`;
        if (group.heading != null && group.heading !== '') {
          group.tokens[0]?.attrSet('id', headingId);
        }
        const html = markdown.renderer.render(group.tokens, markdown.options, {});
        const name =
          group.heading != null && group.heading !== '' ? byHeading.get(group.heading) : undefined;
        if (name == null || name === '') {
          return group.heading != null && group.heading !== ''
            ? `<section aria-labelledby="${headingId}">${html}</section>`
            : html;
        }
        demonstrations.push(name);
        const item = media[name];
        if (!item) {
          throw new Error(`${id}: missing demonstration ${name}`);
        }
        const ship = isShipKitId(id);
        return `<section class="topic-demo-card${ship ? ' ability-card' : ''}" aria-labelledby="${headingId}"><div class="topic-demo-card-copy"><p class="eyebrow">${ship ? 'ABILITY' : 'DEMONSTRATION'}</p>${html}</div><figure class="demo" data-media="${name}"><img src="/wiki/media/${name}.png" width="640" height="360" loading="lazy" alt="${markdown.utils.escapeHtml(item.alt)}" /></figure></section>`;
      })
      .join('');
    const sections = Object.hasOwn(gameReference, id) ? (gameReference[id] ?? []) : [];
    const referenceHtml = sections
      .map(
        (section) =>
          `<section><h2>${markdown.utils.escapeHtml(section.heading)}</h2>${section.paragraphs.map((paragraph) => `<p>${markdown.utils.escapeHtml(paragraph)}</p>`).join('')}</section>`
      )
      .join('');
    const article: WikiArticle = {
      id,
      title,
      category,
      summary,
      order,
      html: `${bodyHtml}${referenceHtml ? `<details class="game-reference"><summary>Exact values and detailed rules</summary>${referenceHtml}</details>` : ''}`,
      searchText: flattened
        .filter(
          (token) =>
            token.type === 'text' ||
            token.type === 'code_inline' ||
            token.type === 'image' ||
            token.type === 'fence'
        )
        .map((token) => token.content)
        .join(' '),
      sections,
      related,
      media: demonstrations,
    };
    return { article, tokens: flattened };
  });
  const ids = new Set(drafts.map(({ article }) => article.id));
  // Each ship kit needs its article and ability demonstration, and every demonstration a place,
  // complete text, existing sources and a GIF and poster whose signatures are valid.
  for (const kit of listShipKits()) {
    if (!drafts.some(({ article }) => article.id === kit.id && article.media.includes(kit.id))) {
      throw new Error(`Missing ship article or ability demonstration: ${kit.id}`);
    }
  }
  for (const [id, item] of Object.entries(media)) {
    if (!drafts.some(({ article }) => article.media.includes(id))) {
      throw new Error(`Unplaced demonstration: ${id}`);
    }
    if (!item.alt.trim() || !item.caption.trim() || !item.sources.length) {
      throw new Error(`Incomplete demonstration: ${id} needs alt text, a caption and sources`);
    }
    for (const path of item.sources) {
      if (!existsSync(resolve(root, path))) {
        throw new Error(`${id}: missing demonstration source ${path}`);
      }
    }
    for (const [extension, signatures] of MEDIA_SIGNATURES) {
      const path = resolve(root, `public/wiki/media/${id}.${extension}`);
      const bytes = existsSync(path) ? readFileSync(path) : undefined;
      if (!signatures.some((signature) => bytes?.subarray(0, signature.length).equals(signature))) {
        throw new Error(`${id}: missing or invalid public/wiki/media/${id}.${extension}`);
      }
    }
  }
  for (const { article, tokens } of drafts) {
    for (const id of article.related) {
      if (!ids.has(id) || id === article.id) {
        throw new Error(`${article.id}: invalid related entry ${id}`);
      }
    }
    for (const token of tokens) {
      if (token.type === 'image') {
        const src = String(token.attrGet('src') ?? '');
        if (!WIKI_UPLOAD_IMAGE_PATTERN.test(src)) {
          throw new Error(
            `${article.id}: images must use PNG, JPEG or WebP from wiki uploads: ${src}`
          );
        }
        if (!token.content.trim()) {
          throw new Error(`${article.id}: add descriptive image alternative text`);
        }
        if (!existsSync(resolve(root, `public${src}`))) {
          throw new Error(`${article.id}: missing image ${src}`);
        }
      }
      if (token.type !== 'link_open') {
        continue;
      }
      const href = String(token.attrGet('href') ?? '');
      if (
        EXTERNAL_OR_MAILTO_LINK_PATTERN.test(href) ||
        href === '/' ||
        href === '/wiki/' ||
        href === '/wiki'
      ) {
        continue;
      }
      const target = WIKI_ARTICLE_ANCHOR_PATTERN.exec(href)?.[1];
      if (!target || (!ids.has(target) && !reservedIds.has(target))) {
        throw new Error(
          `${article.id}: broken or unsupported link ${href}; use /wiki/#article-id for articles`
        );
      }
    }
  }
  return drafts
    .map(({ article }) => article)
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}
