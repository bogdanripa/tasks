import { View } from 'react-native';

/** The Mustered mark (web/src/Logo.tsx) in views: a crew in a row, one of them a bot, on a mustard tile. */
export function Logo({ size = 24 }: { size?: number }) {
  const u = size / 32;
  const ink = '#231B0E';
  return (
    <View style={{ width: size, height: size, borderRadius: 8 * u, backgroundColor: '#F5B301' }}>
      <View style={{ position: 'absolute', left: 4.4 * u, top: 12.4 * u, width: 7.2 * u, height: 7.2 * u, borderRadius: 3.6 * u, backgroundColor: ink }} />
      <View style={{ position: 'absolute', left: 12.4 * u, top: 12.4 * u, width: 7.2 * u, height: 7.2 * u, borderRadius: 1.6 * u, backgroundColor: ink }} />
      <View style={{ position: 'absolute', left: 20.4 * u, top: 12.4 * u, width: 7.2 * u, height: 7.2 * u, borderRadius: 3.6 * u, backgroundColor: ink }} />
    </View>
  );
}
