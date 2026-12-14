// Convert instants to local calendar dates before subtracting. Date-only
// business fields already represent calendar dates in every time zone.
function calendarDay(value) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value))
    return Date.parse(value);
  const d = new Date(value);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
}

export function calendarDays(from, to = new Date()) {
  return (calendarDay(to) - calendarDay(from)) / 86400000;
}

export function ageDays(from, to) {
  return Math.max(0, calendarDays(from, to));
}
