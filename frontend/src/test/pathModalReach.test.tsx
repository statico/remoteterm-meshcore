import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const mockGetPacketReach = vi.fn();

vi.mock('../api', () => ({
  api: { getPacketReach: (id: number) => mockGetPacketReach(id) },
}));

import { PathModal } from '../components/PathModal';

function renderModal(reachEnabled: boolean) {
  return render(
    <PathModal
      open
      onClose={() => {}}
      paths={[{ path: 'AABB', received_at: 1700000000, path_len: 2 }]}
      senderInfo={{ name: 'Alice', publicKeyOrPrefix: 'aa', lat: null, lon: null }}
      contacts={[]}
      config={null}
      packetId={7}
      reachEnabled={reachEnabled}
    />
  );
}

describe('PathModal Check Reach', () => {
  it('is hidden unless a reach source is enabled', () => {
    renderModal(false);
    expect(screen.queryByRole('button', { name: 'Check Reach' })).toBeNull();
  });

  it('shows the merged observer summary', async () => {
    mockGetPacketReach.mockResolvedValue({
      packet_hash: 'a4e5',
      observer_count: 3,
      regions: ['BRU', 'LGG'],
      max_hops: 4,
      sources: ['MeshCore Analyzer'],
      warnings: [],
      checked_at: 1700000000,
    });
    renderModal(true);
    fireEvent.click(screen.getByRole('button', { name: 'Check Reach' }));

    expect(await screen.findByText(/Heard by 3 observers in BRU, LGG, up to 4 hops/)).toBeTruthy();
    expect(mockGetPacketReach).toHaveBeenCalledWith(7);
  });
});
