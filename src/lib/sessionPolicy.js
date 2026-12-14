export function idleWindow(value = "60") {
  const minutes = Number(value);
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 480)
    throw Error("Set BOXY_IDLE_MINUTES between 5 and 480");
  return minutes * 60000;
}
export function active(session, ms, now = Date.now()) {
  return (
    !!session && session.expires > now && (session.lastSeen ?? now) + ms > now
  );
}
export function revocable(sessions, token, userId) {
  return Array.from(sessions.entries())
    .filter(([key, v]) => key !== token && v.id === userId)
    .map(([k]) => k);
}
