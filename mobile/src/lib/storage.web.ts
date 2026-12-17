/** Web builds (used to preview screens in a browser) have no Keychain: localStorage stands in. */
export const storage = {
  get: async (key: string) => localStorage.getItem(key),
  set: async (key: string, value: string) => localStorage.setItem(key, value),
  remove: async (key: string) => localStorage.removeItem(key),
};
