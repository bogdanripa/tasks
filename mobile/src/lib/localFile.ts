import { File, Paths } from 'expo-file-system';

/** One private file in the app's own folder. The Keychain is for the token: it isn't made for drafts of any length. */
const file = () => new File(Paths.document, 'mustered-local.json');

export const localFile = {
  read: (): string | null => {
    const f = file();
    return f.exists ? f.textSync() : null;
  },
  write: (text: string) => file().writeSync(text),
  remove: () => {
    const f = file();
    if (f.exists) f.delete();
  },
};
