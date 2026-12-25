import React from 'react';
import Renderer from 'react-test-renderer';
import { coreApi } from '../src/api/core';
import { CommitsPanel } from '../src/screens/chat/CommitsPanel';

let mockRefresh: () => Promise<void>;
jest.mock('../src/utils/usePollWhileFocused', () => ({
  usePollWhileFocused: (refresh: typeof mockRefresh) => { mockRefresh = refresh; },
}));
const mockNearby: unknown[] = [];
jest.mock('../src/context/NearbyContext', () => ({ useNearby: () => ({ requests: mockNearby }) }));
jest.mock('../src/navigation/navigationRef', () => ({ navigationRef: { navigate: jest.fn() } }));
jest.mock('../src/api/core', () => ({
  coreApi: { getIncomingCommits: jest.fn(), getOutgoingCommits: jest.fn(), getMeetings: jest.fn() },
}));
jest.mock('../src/api/client', () => ({ ApiError: class extends Error {} }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({}) }));
jest.mock('../src/theme/ThemeContext', () => ({ useTheme: () => ({ colors: {} }) }));
jest.mock('../src/context/InvitationsContext', () => ({ useInvitations: () => ({ pending: [], refresh: jest.fn() }) }));
jest.mock('../src/components/Screen', () => ({ Screen: 'Screen' }));
jest.mock('../src/components/Pressable', () => ({ Pressable: 'Button' }));
jest.mock('../src/components/OlgaSpinner', () => ({ OlgaSpinner: 'Spinner' }));
jest.mock('../src/components/Silhouette', () => ({ Silhouette: 'Silhouette' }));
jest.mock('../src/components/ReportMemberSheet', () => ({ ReportMemberSheet: () => null }));
jest.mock('../src/components/Avatar', () => ({}));
jest.mock('../src/components/DialogHost', () => ({}));
jest.mock('../src/components/ListGroup', () => ({}));
jest.mock('../src/components/Pill', () => ({}));
jest.mock('../src/screens/sci/PendingInvitations', () => ({}));
jest.mock('../src/utils/haptics', () => ({}));
jest.mock('lucide-react-native', () => ({ Check: 'Check', X: 'X' }));

it('keeps a received invite actionable when sent requests and meetings fail', async () => {
  (coreApi.getIncomingCommits as jest.Mock).mockResolvedValue([
    { request_id: 'invite', sender: { headline: 'Attendee' }, plan: { when: 'NOW', where: 'THEIR_CHOICE' } },
  ]);
  (coreApi.getOutgoingCommits as jest.Mock).mockRejectedValue(new Error('unavailable'));
  (coreApi.getMeetings as jest.Mock).mockRejectedValue(new Error('unavailable'));
  let root!: ReturnType<typeof Renderer.create>;
  await Renderer.act(async () => { root = Renderer.create(<CommitsPanel />); });
  await Renderer.act(async () => { await mockRefresh(); });
  expect(root.root.findAllByProps({ accessibilityLabel: 'Accept' })).toHaveLength(1);
  expect(JSON.stringify(root.toJSON())).toContain("Couldn't load sent requests");
  await Renderer.act(async () => { root.unmount(); });
});

it('shows an invitation without requiring a meeting plan or event', async () => {
  (coreApi.getIncomingCommits as jest.Mock).mockResolvedValue([
    { request_id: 'invite', context_id: 'SCI_INVITATION', sender: {}, plan: null, event: null },
  ]);
  (coreApi.getOutgoingCommits as jest.Mock).mockResolvedValue([]);
  (coreApi.getMeetings as jest.Mock).mockResolvedValue({ items: [] });
  let root!: ReturnType<typeof Renderer.create>;
  await Renderer.act(async () => { root = Renderer.create(<CommitsPanel />); });
  await Renderer.act(async () => { await mockRefresh(); });
  expect(JSON.stringify(root.toJSON())).toContain('Accepted your invitation');
  expect(root.root.findAllByProps({ accessibilityLabel: 'Accept' })).toHaveLength(1);
  await Renderer.act(async () => { root.unmount(); });
});

it.each([true, false])('shows a Nearby request once (sync link known: %s)', async (linked) => {
  mockNearby.push({ id: 'local', direction: 'in', status: 'pending', peer: { h: 'Nearby attendee' },
    sync: linked ? { serverRequestId: 'server' } : {} });
  (coreApi.getIncomingCommits as jest.Mock).mockResolvedValue([
    { request_id: 'server', nearby_id: linked ? undefined : 'local', sender: { headline: 'Server copy' }, plan: null },
  ]);
  (coreApi.getOutgoingCommits as jest.Mock).mockResolvedValue([]);
  (coreApi.getMeetings as jest.Mock).mockResolvedValue({ items: [] });
  let root!: ReturnType<typeof Renderer.create>;
  try {
    await Renderer.act(async () => { root = Renderer.create(<CommitsPanel />); });
    await Renderer.act(async () => { await mockRefresh(); });
    expect(JSON.stringify(root.toJSON())).toContain('Nearby attendee');
    expect(JSON.stringify(root.toJSON())).not.toContain('Server copy');
    expect(root.root.findAllByProps({ accessibilityLabel: 'Accept' })).toHaveLength(0);
  } finally {
    mockNearby.length = 0;
    await Renderer.act(async () => { root?.unmount(); });
  }
});

it('keeps earlier pages actionable when loading older requests fails', async () => {
  (coreApi.getIncomingCommits as jest.Mock).mockImplementationOnce(async (page) => {
    page([{ request_id: 'first', sender: { headline: 'Recent attendee' }, plan: null }]);
    throw new Error('later page unavailable');
  });
  (coreApi.getOutgoingCommits as jest.Mock).mockResolvedValue([]);
  (coreApi.getMeetings as jest.Mock).mockResolvedValue({ items: [] });
  let root!: ReturnType<typeof Renderer.create>;
  await Renderer.act(async () => { root = Renderer.create(<CommitsPanel />); });
  await Renderer.act(async () => { await mockRefresh(); });
  expect(root.root.findAllByProps({ accessibilityLabel: 'Accept' })).toHaveLength(1);
  expect(JSON.stringify(root.toJSON())).toContain('Some older requests');
  await Renderer.act(async () => { root.unmount(); });
});
