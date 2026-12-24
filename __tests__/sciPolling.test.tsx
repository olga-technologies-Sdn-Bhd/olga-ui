import React from 'react';
import ReactTestRenderer from 'react-test-renderer';
import { AppState } from 'react-native';
import { useBackoffPoll } from '../src/sci/useBackoffPoll';
import { useSciSummaryState } from '../src/sci/useSciSummaryState';
import type { SciSummary } from '../src/api/types';

jest.mock('../src/api/offlineCache', () => ({ readCachedValue: jest.fn(), savePendingSciVersion: jest.fn() }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: jest.fn(() => ({ remove: jest.fn() })) },
}));

const delays = [1000];

it('keeps checking slowly after a delay, returns to idle checks when ready, and pauses in background', async () => {
  jest.useFakeTimers();
  const task = jest.fn<Promise<boolean>, []>().mockResolvedValue(false);
  let polling: ReturnType<typeof useBackoffPoll>;
  function Harness() {
    polling = useBackoffPoll(task, { enabled: true, delaysMs: delays, maxMs: 2000, slowDelayMs: 10000, settledDelayMs: 15000 });
    return null;
  }
  let root: ReturnType<typeof ReactTestRenderer.create>;
  const advance = async (ms: number) => {
    await ReactTestRenderer.act(async () => { jest.advanceTimersByTime(ms); });
  };
  try {
    await ReactTestRenderer.act(async () => { root = ReactTestRenderer.create(<Harness />); });
    expect(task).toHaveBeenCalledTimes(1);
    await advance(1000);
    await advance(1000);
    expect(polling!.timedOut).toBe(true);
    await advance(9999);
    expect(task).toHaveBeenCalledTimes(3);
    await advance(1);
    expect(task).toHaveBeenCalledTimes(4);

    task.mockResolvedValue(true);
    await advance(10000);
    expect(polling!.timedOut).toBe(false);
    await advance(14999);
    expect(task).toHaveBeenCalledTimes(5);
    await advance(1);
    expect(task).toHaveBeenCalledTimes(6);

    const onState = (AppState.addEventListener as jest.Mock).mock.calls[0][1];
    await ReactTestRenderer.act(async () => { onState('background'); });
    await advance(60000);
    expect(task).toHaveBeenCalledTimes(6);
    await ReactTestRenderer.act(async () => { onState('active'); });
    expect(task).toHaveBeenCalledTimes(7);
  } finally {
    await ReactTestRenderer.act(async () => { root!.unmount(); });
    jest.useRealTimers();
  }
});

it('retains confirmed counts during recalculation and keeps member snapshots separate', async () => {
  let state: ReturnType<typeof useSciSummaryState>;
  function Harness({ memberId }: { memberId: string }) {
    state = useSciSummaryState(memberId);
    return null;
  }
  const snapshot = (count: number, status: string, version: number) => ({
    sci_count: count, projection_status: status, projection_version: version,
  } as SciSummary);
  let root: ReturnType<typeof ReactTestRenderer.create>;
  try {
    await ReactTestRenderer.act(async () => { root = ReactTestRenderer.create(<Harness memberId="snapshot-a" />); });
    await ReactTestRenderer.act(async () => { state!.acceptSummary(snapshot(10, 'READY', 1)); });
    await ReactTestRenderer.act(async () => { state!.acceptSummary(snapshot(3, 'RECALCULATING', 2)); });
    expect(state!.summary?.sci_count).toBe(3);
    expect(state!.displayedSummary?.sci_count).toBe(10);
    // A block can change the committed counts during recalculation.
    await ReactTestRenderer.act(async () => {
      state!.acceptSummary({ ...snapshot(9, 'RECALCULATING', 2), published_projection_version: 1 });
    });
    expect(state!.displayedSummary?.sci_count).toBe(9);
    await ReactTestRenderer.act(async () => { state!.acceptSummary(snapshot(12, 'READY', 2)); });
    expect(state!.displayedSummary?.sci_count).toBe(12);
    await ReactTestRenderer.act(async () => { state!.acceptSummary(snapshot(10, 'READY', 1)); });
    expect(state!.displayedSummary?.sci_count).toBe(12);
    await ReactTestRenderer.act(async () => { root!.update(<Harness memberId="snapshot-b" />); });
    expect(state!.displayedSummary).toBeNull();
  } finally {
    await ReactTestRenderer.act(async () => { root!.unmount(); });
  }
});
