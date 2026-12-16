import type { EventSummary } from '../api/types';

// "Only X left" shows from this many seats down.
const FEW_SEATS = 10;

type Seats = Pick<EventSummary, 'remaining_seats' | 'is_registered'>;

// No seats left for someone who hasn't registered. Events without a capacity
// carry no remaining_seats and are never full.
export function isFull(event: Seats) {
  return event.is_registered !== true && typeof event.remaining_seats === 'number' && event.remaining_seats <= 0;
}

// "Only 3 left" while a few seats remain, otherwise null.
export function fewSeatsLabel(event: Seats) {
  const left = event.remaining_seats;
  if (event.is_registered === true || typeof left !== 'number' || left < 1 || left > FEW_SEATS) return null;
  return `Only ${left} left`;
}
