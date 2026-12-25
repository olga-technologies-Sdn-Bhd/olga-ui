import { readCachedValue, savePendingSciVersion } from '../src/api/offlineCache';
jest.mock('../src/api/offlineCache', () => ({ readCachedValue: jest.fn(), savePendingSciVersion: jest.fn() }));

import { expectNewScores, isUpdatingScores, reconcilePendingScores } from '../src/sci/pendingScores';

const ready = (version: number) => ({ projection_status: 'READY', projection_version: version });

describe('scores after saving an intent', () => {
  it('separates intent setup and terminal failures from active scoring', () => {
    const zero = { projection_version: 0, projection_status: 'READY' };
    expect(isUpdatingScores('new', { ...zero, intent_status: 'MISSING' })).toBe(false);
    expect(isUpdatingScores('new', { ...zero, intent_status: 'PROCESSING' })).toBe(true);
    expect(isUpdatingScores('new', { ...zero, intent_status: 'FAILED' })).toBe(false);
    expect(isUpdatingScores('new', { ...zero, projection_status: 'FAILED' })).toBe(false);
  });
  it('only follows the server when nothing was saved', () => {
    expect(isUpdatingScores('mem_none', ready(3))).toBe(false);
    expect(isUpdatingScores('mem_none', null)).toBe(false);
    expect(isUpdatingScores('mem_none', { projection_status: 'RECALCULATING', projection_version: 3 })).toBe(true);
  });

  it('waits for a newer version than the one from before the save', () => {
    expectNewScores('mem_a', 3);
    expect(isUpdatingScores('mem_a', null)).toBe(true);
    expect(isUpdatingScores('mem_a', ready(3))).toBe(true);
    expect(isUpdatingScores('mem_a', { projection_status: 'RECALCULATING', projection_version: 4 })).toBe(true);
    expect(isUpdatingScores('mem_a', ready(4))).toBe(false);
  });

  it('restores pending work and only clears it after a newer READY publication', async () => {
    (readCachedValue as jest.Mock).mockResolvedValueOnce(5);
    await reconcilePendingScores('mem_restart', ready(5));
    expect(isUpdatingScores('mem_restart', ready(5))).toBe(true);
    await reconcilePendingScores('mem_restart', { projection_status: 'RECALCULATING', projection_version: 6 });
    expect(savePendingSciVersion).not.toHaveBeenCalledWith('mem_restart', null);
    await reconcilePendingScores('mem_restart', ready(6));
    expect(savePendingSciVersion).toHaveBeenCalledWith('mem_restart', null);
    expect(isUpdatingScores('mem_restart', ready(6))).toBe(false);
  });

  it('does not make another member wait', () => {
    expectNewScores('mem_a', 3);
    expect(isUpdatingScores('mem_b', ready(3))).toBe(false);
  });
});
