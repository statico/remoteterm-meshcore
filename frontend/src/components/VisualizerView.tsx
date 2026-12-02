import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import type { Channel, Contact, RawPacket, RadioConfig } from '../types';
import { PacketVisualizer3D } from './PacketVisualizer3D';
import { PacketRangeDetails, PacketRangeSelect } from './PacketRangePicker';
import { RawPacketList } from './RawPacketList';
import { DockedPacketInspector } from './RawPacketDetailModal';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';
import { cn } from '@/lib/utils';
import { getVisualizerSettings, saveVisualizerSettings } from '../utils/visualizerSettings';
import { useRawPackets } from '../stores/rawPacketStore';
import { useInspectedPacket, usePacketHistory } from '../hooks/usePacketHistory';

const DESKTOP_QUERY = '(min-width: 768px)';
const NO_PACKETS: RawPacket[] = [];

function subscribeDesktop(onChange: () => void) {
  const query = window.matchMedia(DESKTOP_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

interface VisualizerViewProps {
  contacts: Contact[];
  channels: Channel[];
  config: RadioConfig | null;
}

export function VisualizerView({ contacts, channels, config }: VisualizerViewProps) {
  const livePackets = useRawPackets();
  const history = usePacketHistory();
  const historical = history.state !== null;
  const packets = history.state?.packets ?? livePackets;
  // Both layouts stay mounted; only the visible one should build a large snapshot.
  const isDesktop = useSyncExternalStore(
    subscribeDesktop,
    () => window.matchMedia(DESKTOP_QUERY).matches
  );
  const mobilePackets = historical && isDesktop ? NO_PACKETS : packets;
  const desktopPackets = historical && !isDesktop ? NO_PACKETS : packets;
  const [fullScreen, setFullScreen] = useState(() => getVisualizerSettings().hidePacketFeed);
  const [paneFullScreen, setPaneFullScreen] = useState(false);
  const [selectedPacket, setSelectedPacket] = useInspectedPacket(historical);
  const closeInspector = useCallback(() => setSelectedPacket(null), [setSelectedPacket]);
  const inspector = selectedPacket && (
    <div className="h-3/5 shrink-0 border-t border-border">
      <DockedPacketInspector packet={selectedPacket} channels={channels} onClose={closeInspector} />
    </div>
  );
  const emptyMessage =
    history.state &&
    {
      loading: 'Loading stored packets...',
      error: 'Stored packets could not be loaded.',
      ready: 'No stored packets in this range.',
    }[history.state.status];
  const containerRef = useRef<HTMLDivElement>(null);

  // Persist packet feed visibility to localStorage
  useEffect(() => {
    const current = getVisualizerSettings();
    if (current.hidePacketFeed !== fullScreen) {
      saveVisualizerSettings({ ...current, hidePacketFeed: fullScreen });
    }
  }, [fullScreen]);

  // Sync state when browser exits fullscreen (Escape, F11, etc.)
  useEffect(() => {
    const handler = () => {
      if (!document.fullscreenElement) setPaneFullScreen(false);
    };
    document.addEventListener('fullscreenchange', handler);
    return () => document.removeEventListener('fullscreenchange', handler);
  }, []);

  const toggleFullScreen = useCallback(() => {
    if (!document.fullscreenElement) {
      containerRef.current?.requestFullscreen();
      setPaneFullScreen(true);
    } else {
      document.exitFullscreen();
      // State synced via fullscreenchange handler
    }
  }, []);

  return (
    <div ref={containerRef} className="flex flex-col h-full bg-background">
      {/* Header */}
      <div className="px-4 py-3 border-b border-border font-medium text-lg">
        <div className="flex justify-between items-center gap-2">
          <span>{paneFullScreen ? 'RemoteTerm MeshCore Visualizer' : 'Mesh Visualizer'}</span>
          <div className="flex items-center gap-2">
            <PacketRangeSelect history={history} />
            <button
              className="hidden md:inline-flex items-center justify-center rounded-md p-1.5 text-muted-foreground hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={toggleFullScreen}
              title={paneFullScreen ? 'Exit fullscreen' : 'Fullscreen'}
              aria-label={paneFullScreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            >
              {paneFullScreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
            </button>
          </div>
        </div>
        <PacketRangeDetails
          history={history}
          note="History keeps only the first-heard path of each packet, so this graph is sparser than Live."
        />
      </div>

      {/* Mobile: Tabbed interface */}
      <div className="flex-1 overflow-hidden md:hidden">
        <Tabs defaultValue="visualizer" className="h-full flex flex-col">
          <TabsList className="mx-4 mt-2 grid grid-cols-2">
            <TabsTrigger value="visualizer">Visualizer</TabsTrigger>
            <TabsTrigger value="packets">Packet Feed</TabsTrigger>
          </TabsList>
          <TabsContent value="visualizer" className="flex-1 m-0 overflow-hidden">
            <PacketVisualizer3D
              packets={mobilePackets}
              historical={historical}
              contacts={contacts}
              config={config}
            />
          </TabsContent>
          <TabsContent
            value="packets"
            className="m-0 flex min-h-0 flex-1 flex-col overflow-hidden data-[state=inactive]:hidden"
          >
            <div className="min-h-0 flex-1">
              <RawPacketList
                packets={mobilePackets}
                emptyMessage={emptyMessage ?? undefined}
                channels={channels}
                onPacketClick={setSelectedPacket}
                selectedPacket={selectedPacket}
                autoScroll={selectedPacket === null}
              />
            </div>
            {inspector}
          </TabsContent>
        </Tabs>
      </div>

      {/* Desktop: Split screen (or full screen if toggled) */}
      <div className="hidden md:flex flex-1 overflow-hidden">
        {/* Visualizer panel */}
        <div
          className={cn(
            'overflow-hidden transition-all duration-200',
            fullScreen ? 'flex-1' : 'flex-1 border-r border-border'
          )}
        >
          <PacketVisualizer3D
            packets={desktopPackets}
            historical={historical}
            contacts={contacts}
            config={config}
            fullScreen={fullScreen}
            onFullScreenChange={setFullScreen}
          />
        </div>

        {/* Packet feed panel - hidden when full screen */}
        <div
          className={cn(
            'overflow-hidden transition-all duration-200',
            fullScreen ? 'w-0' : 'w-[31rem] lg:w-[38rem]'
          )}
        >
          <div className="h-full flex flex-col">
            <div className="px-3 py-2 border-b border-border text-sm font-medium text-muted-foreground">
              Packet Feed
            </div>
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <div className="min-h-0 flex-1">
                <RawPacketList
                  packets={desktopPackets}
                  emptyMessage={emptyMessage ?? undefined}
                  channels={channels}
                  onPacketClick={setSelectedPacket}
                  selectedPacket={selectedPacket}
                  autoScroll={selectedPacket === null}
                />
              </div>
              {inspector}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
