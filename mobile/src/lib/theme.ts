import { Platform, useColorScheme } from 'react-native';

/** The web app's palette (web/src/styles.css), so the phone and the browser look like one product. */
const light = {
  bg: '#fcf8ee',
  surface: '#ffffff',
  surface2: '#f4ecd6',
  column: '#f5eedb',
  border: '#e6dbbd',
  text: '#231b0e',
  muted: '#6f6450',
  accent: '#9a5f00',
  accentSoft: '#fff0bf',
  brand: '#f5b301',
  brandInk: '#231b0e',
  agent: '#0b6f66',
  agentSoft: '#d6f5ef',
  issue: '#b8361f',
  task: '#9a5f00',
  danger: '#c62828',
  ok: '#2e7d32',
  selected: '#ffffff',
};

const dark: typeof light = {
  bg: '#14110a',
  surface: '#1e1a10',
  surface2: '#2a2415',
  column: '#19160d',
  border: '#3b331e',
  text: '#f4ecd8',
  muted: '#b3a88c',
  accent: '#ffc62e',
  accentSoft: '#3a2f0e',
  brand: '#f5b301',
  brandInk: '#231b0e',
  agent: '#3fd6c3',
  agentSoft: '#113630',
  issue: '#ff7a5c',
  task: '#ffc62e',
  danger: '#ff6b6b',
  ok: '#6fcf73',
  selected: '#4a4026',
};

export type Colors = typeof light;


export function useColors(): Colors {
  return useColorScheme() === 'dark' ? dark : light;
}

/** The five tabs' header. iOS 26 and later don't draw a large title when the header has a background color, so only Android sets one. */
export function tabHeader(c: Colors) {
  return {
    headerLargeTitleEnabled: true,
    headerTintColor: c.accent,
    headerTitleStyle: { color: c.text },
    headerLargeTitleStyle: { color: c.text },
    headerShadowVisible: false,
    ...(Platform.OS === 'ios' ? {} : { headerStyle: { backgroundColor: c.bg } }),
    contentStyle: { backgroundColor: c.bg },
  };
}

export const radius = 10;
