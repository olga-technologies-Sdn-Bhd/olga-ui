// How a next step's due date reads: on the person page and in Updates.

// 11:30 AM: 12-hour, so morning and evening can't be mixed up.
export const timeOf = (d: Date) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

export function dueLabel(iso: string) {
  const d = new Date(iso);
  const days = Math.round((new Date(d.toDateString()).getTime() - new Date(new Date().toDateString()).getTime()) / 86400000);
  if (days < 0) return 'overdue';
  const day =
    days === 0 ? 'today'
    : days === 1 ? 'tomorrow'
    : days < 7 ? d.toLocaleDateString('en-GB', { weekday: 'short' })
    : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  // Dates set before times could be picked end the day at 23:59: no time shown.
  const allDay = d.getHours() === 23 && d.getMinutes() === 59;
  return allDay ? day : `${day} ${timeOf(d)}`;
}
export const isLate = (iso?: string, done?: boolean) => !!iso && !done && new Date(iso).getTime() < Date.now();

// Due by the end of today (or late): the step shows in Updates.
export function dueByToday(iso: string) {
  const end = new Date();
  end.setHours(23, 59, 59, 999);
  return new Date(iso).getTime() <= end.getTime();
}
