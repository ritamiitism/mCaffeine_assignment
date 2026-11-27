const istFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: 'short',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: true,
});

export function formatIstTimestamp(utcIso) {
  if (!utcIso) return 'Unknown';
  const date = new Date(utcIso);
  if (Number.isNaN(date.getTime())) return 'Invalid timestamp';
  return `${istFormatter.format(date)} IST`;
}

export function computeDelayMs(eventTimestampUtc, receivedAtUtc) {
  const eventMs = new Date(eventTimestampUtc).getTime();
  const receivedMs = new Date(receivedAtUtc).getTime();
  if (Number.isNaN(eventMs) || Number.isNaN(receivedMs)) return null;
  return Math.max(0, receivedMs - eventMs);
}
