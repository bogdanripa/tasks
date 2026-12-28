import { useState, type RefObject, type TextareaHTMLAttributes } from 'react';
import { Avatar } from './ui';

export type Mentionable = { id: string; name: string; kind: string };

/** The "@na" being typed right before the cursor. Names can hold spaces, so it may span a few words. */
function typing(text: string, cursor: number) {
  const m = /(?:^|[\s(*])@([^\n@]{0,40})$/.exec(text.slice(0, cursor));
  return m ? { start: cursor - m[1].length - 1, query: m[1].toLowerCase() } : null;
}

const matches = (people: Mentionable[], query: string) =>
  people
    .filter((p) => {
      const name = p.name.toLowerCase();
      return name !== query.trim() && (name.startsWith(query) || name.split(/\s+/).some((w) => w.startsWith(query)));
    })
    .slice(0, 6);

type Props = Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'onChange' | 'value'> & {
  value: string;
  onChange: (value: string) => void;
  people: Mentionable[];
  textareaRef: RefObject<HTMLTextAreaElement | null>;
};

/** A textarea that suggests people after "@". The server finds the names in the text and notifies them. */
export function MentionTextarea({ value, onChange, people, textareaRef, onKeyDown, ...rest }: Props) {
  const [at, setAt] = useState<{ start: number; query: string } | null>(null);
  const [active, setActive] = useState(0);
  const options = at ? matches(people, at.query) : [];
  const look = (el: HTMLTextAreaElement) => {
    const next = el.selectionStart === el.selectionEnd ? typing(el.value, el.selectionStart) : null;
    if (next?.query !== at?.query) setActive(0);
    setAt(next);
  };
  const pick = (p: Mentionable) => {
    if (!at) return;
    const before = `${value.slice(0, at.start)}@${p.name} `;
    onChange(before + value.slice(at.start + 1 + at.query.length).replace(/^ /, ''));
    setAt(null);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(before.length, before.length);
    });
  };
  return (
    <div className="mention-box">
      <textarea
        {...rest}
        ref={textareaRef}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          look(e.target);
        }}
        onClick={(e) => look(e.currentTarget)}
        onBlur={() => setAt(null)}
        onKeyDown={(e) => {
          if (options.length && !e.nativeEvent.isComposing) {
            const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
            if (step) {
              e.preventDefault();
              return setActive((active + step + options.length) % options.length);
            }
            if ((e.key === 'Enter' && !e.metaKey && !e.ctrlKey) || e.key === 'Tab') {
              e.preventDefault();
              return pick(options[active]);
            }
            if (e.key === 'Escape') {
              e.preventDefault();
              return setAt(null);
            }
          }
          onKeyDown?.(e);
        }}
      />
      {options.length > 0 && (
        <ul className="mention-list" role="listbox" aria-label="People to mention">
          {options.map((p, i) => (
            <li
              key={p.id}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'on' : ''}
              onMouseDown={(e) => {
                e.preventDefault(); // keep the cursor in the text
                pick(p);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <Avatar name={p.name} kind={p.kind} size={20} /> {p.name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** What the server takes as a mention: full names, and first names only one member has. */
export function mentionNames(members: { name: string }[]) {
  const full = members.map((m) => m.name.trim());
  const firsts = full.map((n) => n.split(/\s+/)[0]);
  return [...full, ...firsts.filter((f) => firsts.filter((x) => x.toLowerCase() === f.toLowerCase()).length === 1)];
}

/** remark plugin: "@Name" of a known member stands out. Code isn't touched, as it isn't a text node. */
export function remarkMentions(names: string[]) {
  const known = [...names].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = known.length ? new RegExp(`(?<![\\p{L}\\p{N}_@./-])@(?:${known.join('|')})(?![\\p{L}\\p{N}_-])`, 'giu') : null;
  const walk = (node: any) => {
    if (!node.children || node.type === 'link') return;
    node.children = node.children.flatMap((c: any) => {
      if (c.type !== 'text') {
        walk(c);
        return [c];
      }
      const out: any[] = [];
      let end = 0;
      for (const m of c.value.matchAll(re!)) {
        if (m.index > end) out.push({ type: 'text', value: c.value.slice(end, m.index) });
        out.push({ type: 'mention', data: { hName: 'span', hProperties: { className: 'mention' } }, children: [{ type: 'text', value: m[0] }] });
        end = m.index + m[0].length;
      }
      if (!end) return [c];
      if (end < c.value.length) out.push({ type: 'text', value: c.value.slice(end) });
      return out;
    });
  };
  return () => (tree: any) => {
    if (re) walk(tree);
  };
}
