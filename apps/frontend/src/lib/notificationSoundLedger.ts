// === SOUND CLAIM LEDGER ===
//
// Two independent realtime listeners can see the same event: ChatWorkspace
// hears `chat:new_message` while the notification feed hears `notify:new-message`.
// Both used to play a chime, which is why one incoming message could sound
// twice. The first listener to claim the message id plays; the second is a
// no-op. `seenAt` also covers a poll that discovers the same row a few
// seconds after the socket delivered it.
const seenAt = new Map<string, number>();
const TTL_MS = 8_000;
const MAX_KEYS = 400;

export function claimNotificationSound(key: string): boolean {
  const now = Date.now();
  const previous = seenAt.get(key);
  if (previous !== undefined && now - previous < TTL_MS) return false;
  seenAt.set(key, now);
  if (seenAt.size > MAX_KEYS) {
    for (const [entry, at] of seenAt) {
      if (now - at >= TTL_MS) seenAt.delete(entry);
    }
    if (seenAt.size > MAX_KEYS) {
      const oldest = seenAt.keys().next().value;
      if (oldest) seenAt.delete(oldest);
    }
  }
  return true;
}

export function resetNotificationSoundLedger(): void {
  seenAt.clear();
}
