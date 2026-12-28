const KEY = 'mustered.local';

/** The web preview has no app folder: localStorage stands in. */
export const localFile = {
  read: () => localStorage.getItem(KEY),
  write: (text: string) => localStorage.setItem(KEY, text),
  remove: () => localStorage.removeItem(KEY),
};
