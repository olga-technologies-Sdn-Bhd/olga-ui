import { Bell } from 'lucide-react-native';
import * as Keychain from 'react-native-keychain';
import { showDialog } from '../components/DialogHost';
import { keychainService } from '../config/env';
import { pushRegistration, pushUndecided } from './push';
import { apiSessionRevision, getApiSessionMemberId } from '../auth/apiSession';
import { registerDevice } from '../chat/device';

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

// Only a successful user-initiated share may prompt. Sign-in handles existing grants.
let asking = false;
let explained = false;

export async function pushOnGoLive(memberId: string | null): Promise<void> {
  if (!memberId || asking || explained) return;
  const revision = apiSessionRevision();
  const current = () => getApiSessionMemberId() === memberId && apiSessionRevision() === revision;
  asking = true;
  try {
    if (!current() || await askedBefore() || !(await pushUndecided()) || !current()) return;
    explained = true;
    const decision = explain();
    await Keychain.setGenericPassword('push', 'asked', {
      service: SERVICE,
      accessible: Keychain.ACCESSIBLE.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    }).catch(() => {});
    if (!(await decision) || !current()) return;
    const push = await pushRegistration(true);
    if (push && current()) await registerDevice(push);
  } catch {
    // Notifications are optional. The member can enable them later in Account.
  } finally {
    asking = false;
  }
}
