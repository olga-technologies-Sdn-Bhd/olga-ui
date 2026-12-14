import { Pressable as NativePressable, PressableProps as NativeProps } from 'react-native';
import { trackTap } from '../analytics/analytics';

// track: a fixed name for the tap in analytics, never text that can hold a
// member's name or words. null: not an action (it only catches touches).
export type PressableProps = NativeProps & { track: string | null };

// Every tappable item in the app uses this one, so no tap goes unrecorded.
export function Pressable({ track, onPress, onLongPress, ...rest }: PressableProps) {
  return (
    <NativePressable
      {...rest}
      onPress={onPress && ((e) => { if (track) trackTap(track); onPress(e); })}
      onLongPress={onLongPress && ((e) => { if (track) trackTap(`${track}_hold`); onLongPress(e); })}
    />
  );
}
