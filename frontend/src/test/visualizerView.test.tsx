import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { VisualizerView } from '../components/VisualizerView';
import { api } from '../api';
import { recordRawPacket, resetRawPacketStore, seedRawPacketStore } from '../stores/rawPacketStore';
import type { RawPacket } from '../types';

// The 3D scene needs WebGL, which jsdom does not provide.
vi.mock('../components/PacketVisualizer3D', () => ({
  PacketVisualizer3D: (props: { packets: unknown[]; historical?: boolean }) => (
    <div data-testid="packet-visualizer-3d">
      {`${props.historical ? 'history' : 'live'}:${props.packets.length}`}
    </div>
  ),
}));

function createPacket(overrides: Partial<RawPacket> = {}): RawPacket {
  return {
    id: 1,
    timestamp: 1700000000,
    data: '000000000000',
    payload_type: 'REQ',
    snr: null,
    rssi: null,
    decrypted: false,
    decrypted_info: null,
    ...overrides,
  };
}

describe('VisualizerView packet feed', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetRawPacketStore();
  });

  it('opens the packet analyzer when a feed packet is clicked', () => {
    seedRawPacketStore({ packets: [createPacket({ id: 7, observation_id: 21 })] });
    render(<VisualizerView contacts={[]} channels={[]} config={null} />);

    expect(screen.queryByText('Packet Details')).not.toBeInTheDocument();

    // Desktop split-pane and mobile tab both render the feed, so take the first.
    fireEvent.click(screen.getAllByRole('button', { name: /TF/ })[0]);

    expect(screen.getByText('Packet Details')).toBeInTheDocument();
  });

  it('does not render the analyzer until a packet is selected', () => {
    render(<VisualizerView contacts={[]} channels={[]} config={null} />);

    expect(screen.queryByText('Packet Details')).not.toBeInTheDocument();
  });

  it('gives a stored range to the visible layout only and keeps live packets out', async () => {
    vi.spyOn(api, 'getPacketHistory').mockResolvedValue({
      packets: [{ id: 1, timestamp: 1, data: '00', decrypted: false, decrypted_info: null }],
      has_more: false,
    });
    seedRawPacketStore({ packets: [createPacket({ id: 7 }), createPacket({ id: 8 })] });
    render(<VisualizerView contacts={[]} channels={[]} config={null} />);
    const graphs = () =>
      screen
        .getAllByTestId('packet-visualizer-3d')
        .map((el) => el.textContent)
        .sort();
    expect(graphs()).toEqual(['live:2', 'live:2']);

    const range = screen.getByLabelText('Packet time range');
    fireEvent.change(range, { target: { value: '1h' } });
    await waitFor(() => expect(graphs()).toEqual(['history:0', 'history:1']));
    expect(screen.getByRole('status')).toHaveTextContent('first-heard path');

    act(() => recordRawPacket(createPacket({ id: 9 })));
    expect(graphs()).toEqual(['history:0', 'history:1']);

    fireEvent.change(range, { target: { value: 'live' } });
    expect(graphs()).toEqual(['live:3', 'live:3']);
  });
});
