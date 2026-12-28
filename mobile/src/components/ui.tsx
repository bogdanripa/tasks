import type { ReactNode } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { radius, useColors } from '@/lib/theme';
import type { Kind } from '@/lib/types';

export function Txt({ children, style, muted, small, bold, numberOfLines, selectable }: {
  children: ReactNode; style?: StyleProp<TextStyle>; muted?: boolean; small?: boolean; bold?: boolean; numberOfLines?: number; selectable?: boolean;
}) {
  const c = useColors();
  return (
    <Text
      numberOfLines={numberOfLines}
      selectable={selectable}
      style={[{ color: muted ? c.muted : c.text, fontSize: small ? 13 : 16, fontWeight: bold ? '600' : '400' }, style]}
    >
      {children}
    </Text>
  );
}

const initials = (name?: string | null) =>
  (name ?? '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || '?';

/** A person (round) or an agent (rounded square, teal), like the web's avatars. */
export function Avatar({ name, kind, size = 28 }: { name?: string | null; kind?: Kind | null; size?: number }) {
  const c = useColors();
  if (!name) {
    return <View style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 1, borderStyle: 'dashed', borderColor: c.border }} />;
  }
  const agent = kind === 'agent';
  return (
    <View
      style={{
        width: size, height: size, borderRadius: agent ? size / 4 : size / 2,
        backgroundColor: agent ? c.agentSoft : c.accentSoft, alignItems: 'center', justifyContent: 'center',
      }}
    >
      <Text style={{ fontSize: size * 0.4, fontWeight: '700', color: agent ? c.agent : c.accent }}>{initials(name)}</Text>
    </View>
  );
}

export function TypeDot({ type, size = 8 }: { type: 'issue' | 'task'; size?: number }) {
  const c = useColors();
  return <View style={{ width: size, height: size, borderRadius: type === 'issue' ? size / 2 : 2, backgroundColor: type === 'issue' ? c.issue : c.task }} />;
}

export function TypeBadge({ type }: { type: 'issue' | 'task' }) {
  const c = useColors();
  const color = type === 'issue' ? c.issue : c.task;
  return (
    <View style={[styles.badge, { borderColor: color }]}>
      <Text style={{ color, fontSize: 11, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.4 }}>{type}</Text>
    </View>
  );
}

export function KindBadge({ kind }: { kind: Kind }) {
  const c = useColors();
  if (kind !== 'agent') return null;
  return (
    <View style={[styles.badge, { backgroundColor: c.agentSoft, borderColor: c.agentSoft }]}>
      <Text style={{ color: c.agent, fontSize: 10, fontWeight: '700' }}>AGENT</Text>
    </View>
  );
}

export function Pill({ children, tone }: { children: ReactNode; tone?: 'ok' | 'agent' | 'warn' | 'muted' | 'danger' }) {
  const c = useColors();
  const fg = tone === 'ok' ? c.ok : tone === 'agent' ? c.agent : tone === 'warn' ? c.accent : tone === 'danger' ? c.danger : c.muted;
  const bg = tone === 'agent' ? c.agentSoft : tone === 'warn' ? c.accentSoft : c.surface2;
  return (
    <View style={{ backgroundColor: bg, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 }}>
      <Text style={{ color: fg, fontSize: 12, fontWeight: '600' }}>{children}</Text>
    </View>
  );
}

export function Button({ title, onPress, kind = 'default', small, disabled, busy, style }: {
  title: string; onPress: () => void; kind?: 'primary' | 'default' | 'ghost' | 'danger'; small?: boolean; disabled?: boolean; busy?: boolean; style?: StyleProp<ViewStyle>;
}) {
  const c = useColors();
  // Disabled gets its own colours: a faded brand button still reads as enabled in dark mode.
  const off = disabled && kind !== 'ghost' && kind !== 'danger';
  const bg = off ? c.surface2 : kind === 'primary' ? c.brand : kind === 'default' ? c.surface : 'transparent';
  const fg = off ? c.muted : kind === 'primary' ? c.brandInk : kind === 'danger' ? c.danger : kind === 'ghost' ? c.accent : c.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!(disabled || busy), busy: !!busy }}
      hitSlop={small ? 6 : undefined}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        {
          backgroundColor: bg, borderRadius: radius, borderWidth: kind === 'default' ? StyleSheet.hairlineWidth : 0, borderColor: c.border,
          paddingHorizontal: small ? 12 : 18, paddingVertical: small ? 7 : 12, minHeight: small ? 36 : 46, alignItems: 'center', justifyContent: 'center',
          opacity: disabled && !off ? 0.45 : pressed ? 0.7 : 1, flexDirection: 'row', gap: 8,
        },
        style,
      ]}
    >
      {busy && <ActivityIndicator size="small" color={fg} />}
      <Text style={{ color: fg, fontWeight: '600', fontSize: small ? 14 : 16 }}>{title}</Text>
    </Pressable>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: 'row', backgroundColor: c.surface2, borderRadius: 9, padding: 2 }}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(o.value)}
            hitSlop={{ top: 4, bottom: 4 }}
            style={{ flex: 1, minHeight: 34, justifyContent: 'center', paddingHorizontal: 6, borderRadius: 7, backgroundColor: on ? c.selected : 'transparent', alignItems: 'center' }}
          >
            <Text style={{ color: on ? c.text : c.muted, fontWeight: on ? '600' : '500', fontSize: 13 }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{o.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function ErrorNote({ error }: { error?: string | null }) {
  const c = useColors();
  if (!error) return null;
  return (
    <View style={{ backgroundColor: c.surface2, borderLeftWidth: 3, borderLeftColor: c.danger, padding: 10, borderRadius: 6, marginVertical: 6 }}>
      <Text style={{ color: c.danger }}>{error}</Text>
    </View>
  );
}

export function Loading() {
  const c = useColors();
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 40, backgroundColor: c.bg }}>
      <ActivityIndicator color={c.accent} />
    </View>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <View style={{ padding: 32, alignItems: 'center', gap: 6 }}>
      <Txt bold>{title}</Txt>
      {children && <Txt muted small style={{ textAlign: 'center' }}>{children}</Txt>}
    </View>
  );
}

export function SectionHead({ title, count, right }: { title: string; count?: string | number; right?: ReactNode }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 24, marginBottom: 8, gap: 8 }}>
      <Text style={{ color: c.muted, fontSize: 13, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 }}>{title}</Text>
      {count !== undefined && <Text style={{ color: c.muted, fontSize: 13 }}>{count}</Text>}
      <View style={{ flex: 1 }} />
      {right}
    </View>
  );
}

/** A grouped, rounded list block (iOS settings style). */
export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const c = useColors();
  return (
    <View style={[{ backgroundColor: c.surface, borderRadius: radius + 2, borderWidth: StyleSheet.hairlineWidth, borderColor: c.border, overflow: 'hidden' }, style]}>
      {children}
    </View>
  );
}

/** A tappable row inside a Card: label on the left, value and chevron on the right. */
export function FieldRow({ label, value, onPress, last, external, children }: {
  label: string; value?: ReactNode; onPress?: () => void; last?: boolean; external?: boolean; children?: ReactNode;
}) {
  const c = useColors();
  return (
    <Pressable
      disabled={!onPress}
      onPress={onPress}
      accessible={!children}
      accessibilityRole={onPress ? (external ? 'link' : 'button') : undefined}
      accessibilityLabel={typeof value === 'string' ? `${label}, ${value}` : undefined}
      style={({ pressed }) => ({
        flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 12, gap: 10, minHeight: 46,
        borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth, borderBottomColor: c.border, backgroundColor: pressed ? c.surface2 : 'transparent',
      })}
    >
      <Text style={{ color: c.muted, fontSize: 15, minWidth: 92, maxWidth: '45%' }} numberOfLines={2}>{label}</Text>
      <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, justifyContent: 'flex-end' }}>
        {typeof value === 'string' ? <Text style={{ color: c.text, fontSize: 15 }} numberOfLines={1}>{value}</Text> : value}
        {children}
      </View>
      {onPress && <Text style={{ color: c.muted, fontSize: external ? 15 : 18 }} importantForAccessibility="no">{external ? '↗' : '›'}</Text>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  badge: { borderWidth: 1, borderRadius: 5, paddingHorizontal: 5, paddingVertical: 1 },
});

/** "+" at the right of a header. */
export function HeaderAdd({ label, onPress }: { label: string; onPress: () => void }) {
  const c = useColors();
  return (
    <Pressable onPress={onPress} hitSlop={10} accessibilityRole="button" accessibilityLabel={label}>
      <Text style={{ color: c.accent, fontSize: 28, lineHeight: 32, paddingHorizontal: 8 }}>+</Text>
    </Pressable>
  );
}

/** "Cancel" at the left of a modal's header. Android puts the title right after it, so it needs the gap. */
export function HeaderCancel({ onPress }: { onPress: () => void }) {
  const c = useColors();
  return (
    <Pressable onPress={onPress} hitSlop={10} accessibilityRole="button" style={Platform.OS === 'android' && { marginRight: 20 }}>
      <Text style={{ color: c.accent, fontSize: 17 }}>Cancel</Text>
    </Pressable>
  );
}
