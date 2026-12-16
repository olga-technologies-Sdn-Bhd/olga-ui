import { fewSeatsLabel, isFull } from '../src/events/seats';

describe('event seats', () => {
  test('an event without a capacity is never full', () => {
    expect(isFull({})).toBe(false);
    expect(fewSeatsLabel({})).toBeNull();
  });

  test('full at zero, unless already registered', () => {
    expect(isFull({ remaining_seats: 0 })).toBe(true);
    expect(isFull({ remaining_seats: 0, is_registered: false })).toBe(true);
    expect(isFull({ remaining_seats: 0, is_registered: true })).toBe(false);
    expect(isFull({ remaining_seats: 1 })).toBe(false);
  });

  test('"Only X left" from 10 seats down', () => {
    expect(fewSeatsLabel({ remaining_seats: 11 })).toBeNull();
    expect(fewSeatsLabel({ remaining_seats: 10 })).toBe('Only 10 left');
    expect(fewSeatsLabel({ remaining_seats: 1 })).toBe('Only 1 left');
    expect(fewSeatsLabel({ remaining_seats: 0 })).toBeNull();
    expect(fewSeatsLabel({ remaining_seats: 3, is_registered: true })).toBeNull();
  });
});
