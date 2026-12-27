import { useCallback, useRef, useState, type ReactNode } from 'react';
import { FlatList, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColors } from '@/lib/theme';

export type Option = { value: string; label: string; hint?: string; group?: string; icon?: ReactNode; destructive?: boolean };

type Config = {
  title: string;
  options: Option[];
  selected?: string | null;
  /** Show a filter field (long lists: members, projects). */
  search?: boolean;
  /** Let the person type a value that isn't in the list (skills). */
  custom?: { placeholder: string };
  message?: string;
};

/**
 * A page sheet to choose one thing: a column, an assignee, a project. `open()` resolves with the chosen
 * value, or undefined if the sheet was dismissed.
 */
export function useOptionSheet() {
  const [config, setConfig] = useState<Config | null>(null);
  const [query, setQuery] = useState('');
  const resolver = useRef<((v: string | undefined) => void) | null>(null);
  const c = useColors();
  const insets = useSafeAreaInsets();

  const open = useCallback((cfg: Config) => {
    setQuery('');
    setConfig(cfg);
    return new Promise<string | undefined>((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  const finish = (v: string | undefined) => {
    resolver.current?.(v);
    resolver.current = null;
    setConfig(null);
  };

  const q = query.trim().toLowerCase();
  const shown = config?.options.filter((o) => !q || o.label.toLowerCase().includes(q) || o.hint?.toLowerCase().includes(q)) ?? [];
  const customValue = config?.custom && query.trim() && !config.options.some((o) => o.value.toLowerCase() === q) ? query.trim() : null;
  const rows: Option[] = customValue ? [{ value: customValue, label: `Use “${customValue}”` }, ...shown] : shown;

  const element = (
    <Modal visible={!!config} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => finish(undefined)}>
      {/* A page sheet on iOS; full screen on Android, so keep clear of the status bar. */}
      <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: Platform.OS === 'android' ? insets.top : 0 }}>
        <View style={[styles.head, { borderBottomColor: c.border }]}>
          <Text style={{ color: c.text, fontSize: 17, fontWeight: '600', flex: 1 }} numberOfLines={1}>{config?.title}</Text>
          <Pressable onPress={() => finish(undefined)} hitSlop={12} accessibilityRole="button">
            <Text style={{ color: c.accent, fontSize: 17 }}>Cancel</Text>
          </Pressable>
        </View>
        {config?.message && <Text style={{ color: c.muted, paddingHorizontal: 16, paddingTop: 12, fontSize: 14 }}>{config.message}</Text>}
        {(config?.search || config?.custom) && (
          <TextInput
            autoFocus={!!config?.custom}
            value={query}
            onChangeText={setQuery}
            placeholder={config?.custom?.placeholder ?? 'Filter'}
            placeholderTextColor={c.muted}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="done"
            onSubmitEditing={() => customValue && finish(customValue)}
            style={[styles.search, { backgroundColor: c.surface2, color: c.text }]}
          />
        )}
        <FlatList
          data={rows}
          keyExtractor={(o) => o.value}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
          renderItem={({ item: o, index }) => {
            const header = o.group && o.group !== rows[index - 1]?.group ? o.group : null;
            const on = config?.selected === o.value;
            return (
              <>
                {header && <Text style={[styles.group, { color: c.muted }]}>{header}</Text>}
                <Pressable
                  onPress={() => finish(o.value)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={o.hint ? `${o.label}, ${o.hint}` : o.label}
                  style={({ pressed }) => [styles.row, { borderBottomColor: c.border, backgroundColor: pressed ? c.surface2 : c.surface }]}
                >
                  {o.icon}
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: o.destructive ? c.danger : c.text, fontSize: 16, fontWeight: on ? '600' : '400' }}>{o.label}</Text>
                    {o.hint && <Text style={{ color: c.muted, fontSize: 13 }}>{o.hint}</Text>}
                  </View>
                  {on && <Text style={{ color: c.accent, fontSize: 17, fontWeight: '700' }}>✓</Text>}
                </Pressable>
              </>
            );
          }}
        />
      </View>
    </Modal>
  );

  return { open, element };
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth, gap: 12 },
  search: { margin: 12, marginBottom: 4, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16 },
  group: { fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 13, borderBottomWidth: StyleSheet.hairlineWidth },
});
