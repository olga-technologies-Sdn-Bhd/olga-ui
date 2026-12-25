import { Link2Off } from 'lucide-react-native';
import { Linking } from 'react-native';
import { showDialog } from '../components/DialogHost';

// Opens a web page or another app, and says so when the phone can't.
export function openLink(url: string) {
  Linking.openURL(url).catch(() => {
    showDialog("Couldn't open this link", 'Your phone has no app that can open it, or the address is wrong.', undefined, { icon: Link2Off, tone: 'warning' });
  });
}
