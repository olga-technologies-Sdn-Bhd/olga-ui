import React from 'react';
import Renderer from 'react-test-renderer';
import { coreApi } from '../src/api/core';
import { InvitationsProvider, useInvitations } from '../src/context/InvitationsContext';

jest.mock('../src/api/core', () => ({ coreApi: { listPendingInvitations: jest.fn() } }));
jest.mock('../src/sci/problems', () => ({ safeLogLine: () => undefined }));

let inbox: ReturnType<typeof useInvitations>;
function Probe() {
  inbox = useInvitations();
  return null;
}
const api = coreApi.listPendingInvitations as jest.Mock;
const row = (invitation_id: string) => ({ invitation_id });

it('keeps a loaded page during failure, retries the cursor and deduplicates across pages', async () => {
  api.mockReset().mockResolvedValueOnce({ items: [row('a')], next_cursor: 'older' })
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ items: [row('a'), row('b')] });
  let root!: ReturnType<typeof Renderer.create>;
  await Renderer.act(async () => { root = Renderer.create(<InvitationsProvider><Probe /></InvitationsProvider>); });
  try {
    expect(inbox.hasMore).toBe(true);
    await Renderer.act(async () => { await inbox.loadMore(); });
    expect(inbox.error).toBeTruthy();
    expect(inbox.pending).toEqual([row('a')]);
    await Renderer.act(async () => { await inbox.retry(); });
    expect(api).toHaveBeenLastCalledWith('older');
    expect(inbox.error).toBeNull();
    expect(inbox.hasMore).toBe(false);
    expect(inbox.pending).toEqual([row('a'), row('b')]);
  } finally { await Renderer.act(async () => { root.unmount(); }); }
});

it('retries the first page, accepts a legacy array and ignores an answer overtaken by a removal', async () => {
  api.mockReset().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([row('a')]);
  let root!: ReturnType<typeof Renderer.create>;
  await Renderer.act(async () => { root = Renderer.create(<InvitationsProvider><Probe /></InvitationsProvider>); });
  try {
    expect(inbox.error).toBeTruthy();
    await Renderer.act(async () => { await inbox.retry(); });
    expect(inbox.pending).toEqual([row('a')]);
    api.mockResolvedValueOnce([row('a')]);
    await Renderer.act(async () => {
      const refresh = inbox.refresh();
      inbox.remove('a');
      await refresh;
    });
    expect(inbox.pending).toEqual([]);
  } finally { await Renderer.act(async () => { root.unmount(); }); }
});
