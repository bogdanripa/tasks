import * as ImagePicker from 'expo-image-picker';
import { ActionSheetIOS, Alert, Platform } from 'react-native';
import { api } from './api';

const ALLOWED = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

async function choose(): Promise<'camera' | 'library' | null> {
  if (Platform.OS === 'web') return 'library';
  if (Platform.OS === 'android')
    return new Promise((resolve) =>
      Alert.alert('Add a photo', undefined, [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
        { text: 'Take photo', onPress: () => resolve('camera') },
        { text: 'Choose from library', onPress: () => resolve('library') },
      ], { cancelable: true, onDismiss: () => resolve(null) }),
    );
  return new Promise((resolve) =>
    ActionSheetIOS.showActionSheetWithOptions(
      { options: ['Take photo', 'Choose from library', 'Cancel'], cancelButtonIndex: 2 },
      (i) => resolve(i === 0 ? 'camera' : i === 1 ? 'library' : null),
    ),
  );
}

/**
 * Pick or take a photo, upload it to the organization (POST /api/orgs/:org/images), and return the Markdown
 * that embeds it, or null if the person backed out.
 */
export async function attachImage(org: string): Promise<string | null> {
  const source = await choose();
  if (!source) return null;
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], base64: true, quality: 0.7, allowsEditing: false };
  if (source === 'camera') {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Camera access is off', 'Allow camera access for Mustered in the Settings app to take photos.');
      return null;
    }
  }
  const result = source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  if (result.canceled || !result.assets[0]?.base64) return null;
  const asset = result.assets[0];
  // The picker re-encodes to JPEG when it compresses; HEIC and friends aren't accepted by the server.
  const mimeType = asset.mimeType && ALLOWED.includes(asset.mimeType) ? asset.mimeType : 'image/jpeg';
  const img = await api<{ id: string; url: string }>('POST', `/api/orgs/${org}/images`, { data: asset.base64, mimeType });
  return `![image](${img.url})`;
}
