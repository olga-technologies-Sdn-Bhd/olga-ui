import { Bell } from 'lucide-react-native';
import * as Keychain from 'react-native-keychain';
import { showDialog } from '../components/DialogHost';
import { keychainService } from '../config/env';
import { PushRegistration, pushRegistration, pushUndecided } from './push';

// The phone's own permission prompt can be shown only once or twice, so Ol-ga
// first says why (once per installation). "Not now" leaves the prompt unused;
// Account > Notifications can ask again later.
const SERVICE = keychainService('olga.push-asked');

async function askedBefore(): Promise<boolean> {
  return !!(await Keychain.getGenericPassword({ service: SERVICE }).catch(() => false));
}

function explain(): Promise<boolean> {
  return new Promise((resolve) =>
    showDialog(
      'Know when someone wants to meet you',
      'Get a notification for Commits, messages and your events. Never the message text, and you choose what in Account › Notifications.',
      [
        { text: 'Not now', style: 'cancel', onPress: () => resolve(false) },
        { text: 'Turn on', onPress: () => resolve(true) },
      ],
      { icon: Bell }
    )
  );
}

// At sign-in: the token when allowed; asks (once, after explaining) when the
// member hasn't answered yet.
export async function pushOnSignIn(): Promise<PushRegistration | null> {
  if (!(await pushUndecided())) return pushRegistration(false);
  if (await askedBefore()) return null;
  await Keychain.setGenericPassword('push', 'asked', {
    service: SERVICE,
    accessible: Keychain.ACCESSIBLE.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  }).catch(() => {});
  return (await explain()) ? pushRegistration(true) : null;
}
