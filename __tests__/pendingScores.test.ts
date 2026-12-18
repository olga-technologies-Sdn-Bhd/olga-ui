import { expectNewScores, isUpdatingScores } from '../src/sci/pendingScores';

const ready = (version: number) => ({ projection_status: 'READY', projection_version: version });

describe('scores after saving an intent', () => {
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

  it('does not make another member wait', () => {
    expectNewScores('mem_a', 3);
    expect(isUpdatingScores('mem_b', ready(3))).toBe(false);
  });
});
