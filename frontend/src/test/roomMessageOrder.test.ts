import { describe, expect, it } from 'vitest';

import type { Message } from '../types';
import { sortRoomMessages } from '../utils/roomMessageOrder';

const msg = (id: number, sender_timestamp: number | null, received_at: number) =>
  ({ id, sender_timestamp, received_at }) as Message;
const ids = (messages: Message[]) => sortRoomMessages(messages).map((m) => m.id);

describe('sortRoomMessages', () => {
  it('keeps replies below the posts they answer when the room clock is fast', () => {
    // Post A, our reply, post B, our reply; the room runs about 80s ahead.
    expect(ids([msg(4, 211, 211), msg(3, 192, 115), msg(2, 54, 54), msg(1, 93, 14)])).toEqual([
      1, 2, 3, 4,
    ]);
  });

  it('puts a replay burst in its original order', () => {
    expect(ids([msg(1, 300, 1000), msg(2, 100, 1001), msg(3, 200, 1002)])).toEqual([2, 3, 1]);
  });

  it('falls back to received_at, then id', () => {
    expect(ids([msg(3, null, 50), msg(2, null, 50), msg(1, 60, 60)])).toEqual([2, 3, 1]);
  });
});
