import * as Haptics from 'expo-haptics';
import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '@/lib/api';
import { shortRef } from '@/lib/format';
import { commentDraft, useDraft } from '@/lib/local';
import { useFetch } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { useColors } from '@/lib/theme';
import type { Member } from '@/lib/types';
import { mentionable, useMentions } from './Mentions';
import { ErrorNote } from './ui';

export type ReplyTo = { ref: string; title: string; from: string; excerpt?: string };

/** Comment on an item without opening it. Shares its draft with the item's own comment box. */
export function ReplySheet({ to, onClose, onSent }: { to: ReplyTo | null; onClose: () => void; onSent: () => void }) {
  return (
    <Modal visible={!!to} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      {to && <Reply key={to.ref} to={to} onClose={onClose} onSent={onSent} />}
    </Modal>
  );
}

function Reply({ to, onClose, onSent }: { to: ReplyTo; onClose: () => void; onSent: () => void }) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const [body, setBody] = useDraft(commentDraft(to.ref));
  const { me } = useSession();
  const members = useFetch<{ members: Member[] }>(`/api/orgs/${to.ref.split('/')[0]}`).data?.members ?? [];
  const mentions = useMentions(body, setBody, mentionable(members, me?.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const off = !body.trim() || busy;
  const send = async () => {
    setBusy(true);
    try {
      await api('POST', `/api/comments/${to.ref}`, { body });
      setBody('');
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onSent();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: c.bg, paddingTop: Platform.OS === 'android' ? insets.top : 0 }}>
      <View style={[styles.head, { borderBottomColor: c.border }]}>
        <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button"><Text style={{ color: c.accent, fontSize: 17 }}>Close</Text></Pressable>
        <Text style={{ color: c.text, fontSize: 17, fontWeight: '600' }}>Reply on {shortRef(to.ref)}</Text>
        <Pressable onPress={send} disabled={off} hitSlop={10} accessibilityRole="button" accessibilityState={{ disabled: off }}>
          <Text style={{ color: c.accent, fontSize: 17, fontWeight: '700', opacity: off ? 0.4 : 1 }}>Send</Text>
        </Pressable>
      </View>
      <View style={{ padding: 16, paddingBottom: 0, gap: 8 }}>
        <Text style={{ color: c.muted, fontSize: 14 }} numberOfLines={2}>{to.title}</Text>
        {!!to.excerpt && (
          <ScrollView style={{ maxHeight: 120, borderLeftWidth: 3, borderLeftColor: c.border, paddingLeft: 10 }}>
            <Text style={{ color: c.text, fontSize: 15 }}><Text style={{ fontWeight: '600' }}>{to.from}:</Text> {to.excerpt}</Text>
          </ScrollView>
        )}
        <ErrorNote error={error} />
        {mentions.bar}
      </View>
      <TextInput
        autoFocus
        multiline
        value={body}
        onChangeText={setBody}
        {...mentions.inputProps}
        placeholder="Write a comment… @ to mention someone"
        placeholderTextColor={c.muted}
        style={{ flex: 1, padding: 16, fontSize: 16, color: c.text, textAlignVertical: 'top' }}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth },
});
