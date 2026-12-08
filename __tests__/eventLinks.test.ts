import { Linking } from 'react-native';
import { environment } from '../src/config/environments/selected';
import { eventIdFromLink, flushEventLinks, setEventOpener, startEventLinks } from '../src/navigation/eventLinks';
import { clearInviteToken, flushInviteLinks, heldInviteToken, setInviteOpener, startInviteLinks } from '../src/navigation/inviteLinks';

const scheme = environment.linkScheme;

describe('eventIdFromLink', () => {
  it('reads the event id', () => {
    expect(eventIdFromLink(`${scheme}://event/evt_e0cf28419c4f685f67fcd781074ed355`)).toBe('evt_e0cf28419c4f685f67fcd781074ed355');
  });

  it('allows a trailing slash or query', () => {
    expect(eventIdFromLink(`${scheme}://event/evt_1/`)).toBe('evt_1');
    expect(eventIdFromLink(`${scheme}://event/evt_1?src=qr`)).toBe('evt_1');
  });

  it('ignores other links', () => {
    expect(eventIdFromLink(null)).toBeNull();
    expect(eventIdFromLink(`${scheme}://profile/evt_1`)).toBeNull();
    expect(eventIdFromLink('olga-dev://auth?code=x')).toBeNull();
    expect(eventIdFromLink(`other://event/evt_1`)).toBeNull();
    expect(eventIdFromLink(`${scheme}://event/../../x`)).toBeNull();
  });
});

it('keeps the launch link until navigation accepts it, then opens it only once', async () => {
  const initialUrl = jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(`${scheme}://event/evt_retry`);
  const subscription = jest.spyOn(Linking, 'addEventListener').mockReturnValue(
    { remove: jest.fn() } as ReturnType<typeof Linking.addEventListener>,
  );
  const open = jest.fn().mockReturnValueOnce(false).mockReturnValue(true);
  try {
    setEventOpener(open);
    startEventLinks();
    await Promise.resolve();
    expect(open).toHaveBeenCalledTimes(1);
    flushEventLinks();
    flushEventLinks();
    expect(open.mock.calls).toEqual([['evt_retry'], ['evt_retry']]);
  } finally {
    setEventOpener(null);
    initialUrl.mockRestore();
    subscription.mockRestore();
  }
});

it('opens each invitation once and keeps a newer link when the previous screen clears its token', async () => {
  const first = 'a'.repeat(64);
  const second = 'b'.repeat(64);
  const initialUrl = jest.spyOn(Linking, 'getInitialURL').mockResolvedValue(`${scheme}://invitations/${first}`);
  let onUrl!: (event: { url: string }) => void;
  const subscription = jest.spyOn(Linking, 'addEventListener').mockImplementation((_type, listener) => {
    onUrl = listener;
    return { remove: jest.fn() } as ReturnType<typeof Linking.addEventListener>;
  });
  const open = jest.fn().mockReturnValue(true);
  try {
    setInviteOpener(open);
    startInviteLinks();
    await Promise.resolve();
    flushInviteLinks();
    expect(open).toHaveBeenCalledTimes(1);
    const firstRevision = open.mock.calls[0][0] as number;
    expect(heldInviteToken(firstRevision)).toBe(first);

    onUrl({ url: `${scheme}://invitations/${second}` });
    clearInviteToken(first);
    flushInviteLinks();
    expect(open).toHaveBeenCalledTimes(2);
    expect(heldInviteToken(firstRevision)).toBeNull();
    expect(heldInviteToken(open.mock.calls[1][0] as number)).toBe(second);
  } finally {
    clearInviteToken(second);
    setInviteOpener(null);
    initialUrl.mockRestore();
    subscription.mockRestore();
  }
});
