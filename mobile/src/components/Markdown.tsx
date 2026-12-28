import { Image } from 'expo-image';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { marked, type Token, type Tokens } from 'marked';
import { useMemo, useState, type ReactNode } from 'react';
import { Platform, StyleSheet, Text, View, type TextStyle } from 'react-native';
import { absolute, authHeaders, isOwnUrl, itemHref } from '@/lib/api';
import { useColors, type Colors } from '@/lib/theme';

/**
 * GitHub-flavored Markdown rendered with native views. Raw HTML is shown as text, as on the web, so user
 * content can't inject markup. Images (uploaded ones live at /api/images/<id>) are fetched with the token.
 */
export function Markdown({ children, size = 16, names }: { children: string; size?: number; names?: string[] }) {
  const c = useColors();
  const known = names?.join('\n');
  const tokens = useMemo(() => {
    const parsed = marked.lexer(children ?? '', { gfm: true });
    if (known && children.includes('@')) markMentions(parsed, known.split('\n'));
    return parsed;
  }, [children, known]);
  return <View style={{ gap: 10 }}>{blocks(tokens, c, size)}</View>;
}

/** Split "@Name" of known members out of the plain text, so it can stand out. */
function markMentions(tokens: Token[], names: string[]) {
  const escaped = [...names].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  // The character before is checked by hand: not every phone's engine has had lookbehind for long.
  const re = new RegExp(`@(?:${escaped.join('|')})(?![\\p{L}\\p{N}_-])`, 'giu');
  const walk = (list: Token[]) => {
    for (let i = 0; i < list.length; i++) {
      const t = list[i] as any;
      if (t.type === 'link') continue;
      if (t.type !== 'text' || t.tokens) {
        if (t.tokens) walk(t.tokens);
        t.items?.forEach((it: Tokens.ListItem) => walk(it.tokens));
        [t.header, ...(t.rows ?? [])].forEach((row?: Tokens.TableCell[]) => row?.forEach?.((cell) => walk(cell.tokens)));
        continue;
      }
      const parts: Token[] = [];
      let end = 0;
      for (const m of (t.text as string).matchAll(re)) {
        if (/[\p{L}\p{N}_@./-]$/u.test(t.text.slice(0, m.index))) continue;
        if (m.index > end) parts.push({ type: 'text', raw: t.text.slice(end, m.index), text: t.text.slice(end, m.index) } as Tokens.Text);
        parts.push({ type: 'mention', raw: m[0], text: m[0] } as Tokens.Generic);
        end = m.index + m[0].length;
      }
      if (!end) continue;
      if (end < t.text.length) parts.push({ type: 'text', raw: t.text.slice(end), text: t.text.slice(end) } as Tokens.Text);
      list.splice(i, 1, ...parts);
      i += parts.length - 1;
    }
  };
  walk(tokens);
}

const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });

function openLink(href: string) {
  // Links to items in this Mustered open in the app: /app/i/org/KEY-12 or …/i/org/KEY-12.
  const m = /\/i\/([^/]+)\/([A-Z][A-Z0-9]*-\d+)\/?$/.exec(href);
  if (m && isOwnUrl(href)) {
    router.push(itemHref(`${m[1]}/${m[2]}`));
    return;
  }
  WebBrowser.openBrowserAsync(absolute(href));
}

function blocks(tokens: Token[], c: Colors, size: number): ReactNode[] {
  return tokens.map((t, i) => block(t, c, size, i)).filter(Boolean);
}

function block(t: Token, c: Colors, size: number, key: number): ReactNode {
  const base: TextStyle = { color: c.text, fontSize: size, lineHeight: size * 1.45 };
  switch (t.type) {
    case 'space':
      return null;
    case 'heading': {
      const h = t as Tokens.Heading;
      const fs = [0, 22, 19, 17, 16, 15, 14][h.depth] ?? size;
      return <Paragraph key={key} tokens={h.tokens} style={{ ...base, fontSize: fs, lineHeight: fs * 1.3, fontWeight: '700' }} c={c} />;
    }
    case 'paragraph':
      return <Paragraph key={key} tokens={(t as Tokens.Paragraph).tokens} style={base} c={c} />;
    case 'text': {
      const tt = t as Tokens.Text;
      return <Paragraph key={key} tokens={tt.tokens ?? [{ type: 'text', raw: tt.raw, text: tt.text } as Tokens.Text]} style={base} c={c} />;
    }
    case 'code':
      return (
        <View key={key} style={{ backgroundColor: c.surface2, borderRadius: 8, padding: 10 }}>
          <Text selectable style={{ fontFamily: mono, fontSize: 13, color: c.text }}>{(t as Tokens.Code).text}</Text>
        </View>
      );
    case 'blockquote':
      return (
        <View key={key} style={{ borderLeftWidth: 3, borderLeftColor: c.border, paddingLeft: 10, gap: 8 }}>
          {blocks((t as Tokens.Blockquote).tokens, { ...c, text: c.muted }, size)}
        </View>
      );
    case 'list': {
      const l = t as Tokens.List;
      const start = typeof l.start === 'number' ? l.start : 1;
      return (
        <View key={key} style={{ gap: 4 }}>
          {l.items.map((it, n) => (
            <View key={n} style={{ flexDirection: 'row', gap: 8 }}>
              <Text style={{ ...base, minWidth: 18, color: it.task ? (it.checked ? c.ok : c.muted) : c.muted }}>
                {it.task ? (it.checked ? '☑' : '☐') : l.ordered ? `${start + n}.` : '•'}
              </Text>
              <View style={{ flex: 1, gap: 4 }}>{blocks(it.tokens.filter((x) => x.type !== 'checkbox'), c, size)}</View>
            </View>
          ))}
        </View>
      );
    }
    case 'hr':
      return <View key={key} style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.border, marginVertical: 4 }} />;
    case 'table': {
      const tb = t as Tokens.Table;
      const row = (cells: Tokens.TableCell[], head: boolean, k: number) => (
        <View key={k} style={{ flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth, borderColor: c.border }}>
          {cells.map((cell, n) => (
            <View key={n} style={{ flex: 1, padding: 6 }}>
              <Paragraph tokens={cell.tokens} style={{ ...base, fontSize: size - 2, fontWeight: head ? '600' : '400' }} c={c} />
            </View>
          ))}
        </View>
      );
      return (
        <View key={key} style={{ borderWidth: StyleSheet.hairlineWidth, borderColor: c.border, borderRadius: 6 }}>
          {row(tb.header, true, -1)}
          {tb.rows.map((r, n) => row(r, false, n))}
        </View>
      );
    }
    case 'html':
      return <Text key={key} style={base}>{t.raw}</Text>;
    default:
      return 'tokens' in t && Array.isArray(t.tokens) ? <Paragraph key={key} tokens={t.tokens as Token[]} style={base} c={c} /> : <Text key={key} style={base}>{t.raw}</Text>;
  }
}

/** Inline content; images break the paragraph into text runs and image blocks. */
function Paragraph({ tokens, style, c }: { tokens: Token[]; style: TextStyle; c: Colors }) {
  const runs: (Token[] | Tokens.Image)[] = [];
  for (const t of tokens) {
    if (t.type === 'image') runs.push(t as Tokens.Image);
    else if (Array.isArray(runs.at(-1))) (runs.at(-1) as Token[]).push(t);
    else runs.push([t]);
  }
  if (runs.length === 1 && Array.isArray(runs[0])) return <Text selectable style={style}>{inline(runs[0], c, style)}</Text>;
  return (
    <View style={{ gap: 8 }}>
      {runs.map((r, i) =>
        Array.isArray(r) ? (
          r.every((t) => t.type === 'text' && !t.raw.trim()) ? null : <Text key={i} selectable style={style}>{inline(r, c, style)}</Text>
        ) : (
          <MdImage key={i} src={r.href} alt={r.text} />
        ),
      )}
    </View>
  );
}

function inline(tokens: Token[], c: Colors, style: TextStyle): ReactNode[] {
  return tokens.map((t, i) => {
    switch (t.type) {
      case 'strong':
        return <Text key={i} style={{ fontWeight: '700' }}>{inline((t as Tokens.Strong).tokens, c, style)}</Text>;
      case 'em':
        return <Text key={i} style={{ fontStyle: 'italic' }}>{inline((t as Tokens.Em).tokens, c, style)}</Text>;
      case 'del':
        return <Text key={i} style={{ textDecorationLine: 'line-through' }}>{inline((t as Tokens.Del).tokens, c, style)}</Text>;
      case 'codespan':
        return <Text key={i} style={{ fontFamily: mono, fontSize: (style.fontSize ?? 16) - 2, backgroundColor: c.surface2 }}>{(t as Tokens.Codespan).text}</Text>;
      case 'link': {
        const l = t as Tokens.Link;
        return <Text key={i} style={{ color: c.accent, textDecorationLine: 'underline' }} onPress={() => openLink(l.href)}>{inline(l.tokens, c, style)}</Text>;
      }
      case 'mention':
        return <Text key={i} style={{ color: c.accent, backgroundColor: c.accentSoft, fontWeight: '500' }}>{decode((t as Tokens.Generic).text)}</Text>;
      case 'br':
        return '\n';
      case 'image':
        return <Text key={i} style={{ color: c.muted }}>[{(t as Tokens.Image).text || 'image'}]</Text>;
      case 'text': {
        const tt = t as Tokens.Text;
        return tt.tokens ? <Text key={i}>{inline(tt.tokens, c, style)}</Text> : decode(tt.text);
      }
      case 'escape':
        return (t as Tokens.Escape).text;
      default:
        return t.raw;
    }
  });
}

const decode = (s: string) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[e as string]!);

function MdImage({ src, alt }: { src: string; alt: string }) {
  const c = useColors();
  const [ratio, setRatio] = useState(4 / 3);
  return (
    <Image
      source={{ uri: absolute(src), headers: isOwnUrl(src) ? authHeaders() : undefined }}
      accessibilityLabel={alt || 'Image'}
      contentFit="contain"
      onLoad={(e) => e.source.width && setRatio(e.source.width / e.source.height)}
      style={{ width: '100%', aspectRatio: ratio, borderRadius: 8, backgroundColor: c.surface2 }}
    />
  );
}
