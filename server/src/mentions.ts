/** @mentions in Markdown: "@Ann Lee, can you check?" names a member of the item's organization. */

type Named = { id: string; name: string };

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Code and quoted replies can hold an "@name" that isn't addressed to anyone now. */
const spoken = (md: string) =>
  md
    .replace(/^ {0,3}(```|~~~)[\s\S]*?(^ {0,3}\1|$(?![\s\S]))/gm, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/^ {0,3}>.*$/gm, ' ');

/**
 * Ids of the members mentioned in `md`, by full name or by a first name only one of them has. Any case.
 * Names can hold spaces, so longer ones are matched first: "@Ann Lee" is Ann Lee, not also Ann.
 */
export function findMentions(md: string, members: Named[]): string[] {
  if (!md.includes('@')) return [];
  let text = spoken(md);
  const names = new Map<string, Set<string>>();
  const firsts = new Map<string, Set<string>>();
  const add = (map: Map<string, Set<string>>, name: string, id: string) => {
    const k = name.trim().toLowerCase();
    if (k) map.set(k, (map.get(k) ?? new Set()).add(id));
  };
  for (const m of members) {
    add(names, m.name, m.id);
    add(firsts, m.name.trim().split(/\s+/)[0], m.id);
  }
  for (const [first, ids] of firsts) if (ids.size === 1 && !names.has(first)) names.set(first, ids);

  const found = new Set<string>();
  for (const [name, ids] of [...names].sort(([a], [b]) => b.length - a.length)) {
    // Not inside a word or an address ("me@ann.dev"), and not the start of a longer name ("@anna").
    const re = new RegExp(`(?<![\\p{L}\\p{N}_@./-])@${escape(name)}(?![\\p{L}\\p{N}_-])`, 'giu');
    const rest = text.replace(re, ' ');
    if (rest === text) continue;
    text = rest;
    for (const id of ids) found.add(id);
  }
  return [...found];
}
