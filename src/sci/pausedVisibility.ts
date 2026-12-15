import { EyeOff } from 'lucide-react-native';
import { showDialog } from '../components/DialogHost';

// Before Go Live or Anywhere starts: if the member paused their visibility,
// ask first. Resolves true when it may go ahead (and the pause is lifted).
export function confirmVisible(paused: boolean, resume: () => void): Promise<boolean> {
  if (!paused) return Promise.resolve(true);
  return new Promise((resolve) =>
    showDialog(
      'Your visibility is paused',
      'Nobody can see you live while it’s paused. Turn it back on to go live?',
      [
        { text: 'Keep paused', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Turn visibility on', onPress: () => { resume(); resolve(true); } },
      ],
      { icon: EyeOff }
    )
  );
}
