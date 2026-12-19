import type { Message } from '../types';

// Room servers replay stored history as a burst of DMs: received together, but with
// sender_timestamps (the room's clock) spanning a wide range. The earlier of the two
// times keeps a replay in its original order, and stops a room whose clock runs fast
// from sorting live posts below our replies to them.
// ponytail: a room whose clock runs slow still sorts live posts early; fixing that
// needs a per-room clock offset estimate.
const orderTime = (m: Message) => Math.min(m.sender_timestamp ?? m.received_at, m.received_at);

export function sortRoomMessages(messages: Message[]): Message[] {
  return [...messages].sort((a, b) => orderTime(a) - orderTime(b) || a.id - b.id);
}
