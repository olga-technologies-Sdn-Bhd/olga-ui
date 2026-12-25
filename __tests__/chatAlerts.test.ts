import { claimChatAlert } from '../src/push/chatAlerts';

describe('foreground chat alerts', () => {
  it('alerts once for each message, while allowing different messages and members', () => {
    expect(claimChatAlert('a', 'message-1')).toBe(true);
    expect(claimChatAlert('a', 'message-1')).toBe(false);
    expect(claimChatAlert('a', 'message-2')).toBe(true);
    expect(claimChatAlert('b', 'message-1')).toBe(true);
    expect(claimChatAlert(null, 'message-1')).toBe(false);
  });
});
