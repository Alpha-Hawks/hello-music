import { ExternalLink, Plug, Radio, WifiOff } from 'lucide-react';
import { useDesktopConnection } from './useDesktopConnection';

/**
 * Compact sidebar status card displaying truthful real-time Chrome Extension,
 * YouTube Music tab, and network connectivity status, plus 1-click mode switching.
 */
export function ConnectionStatusPill({ onNavigate }: { onNavigate?: () => void }) {
  const isDesktopApp = useDesktopConnection((s) => s.isDesktopApp);
  const online = useDesktopConnection((s) => s.online);
  const extensionConnected = useDesktopConnection((s) => s.extensionConnected);
  const ytm = useDesktopConnection((s) => s.ytm);
  const mode = useDesktopConnection((s) => s.mode);
  const setMode = useDesktopConnection((s) => s.setMode);
  const setSetupOpen = useDesktopConnection((s) => s.setSetupOpen);
  const sendYtmCommand = useDesktopConnection((s) => s.sendYtmCommand);

  if (!online) {
    return (
      <div
        className="flex items-center gap-2.5 rounded-[12px] bg-quinary/70 px-2.5 py-2 type-caption text-primary"
        role="status"
      >
        <WifiOff size={15} className="shrink-0 text-[#ff9f0a]" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">Offline Mode</p>
          <p className="truncate text-secondary">Local library ready · Streaming paused</p>
        </div>
      </div>
    );
  }

  // Only show the native desktop bridge pill inside the Desktop App (or whenever YTM sync is active).
  if (!isDesktopApp && !ytm.available) return null;

  let dotClass = 'bg-secondary/60';
  let statusTitle = 'Extension Disconnected';
  let statusDetail = 'Standalone Mode';

  if (extensionConnected) {
    if (ytm.available && ytm.title) {
      dotClass = mode === 'ytm-connected' ? 'bg-[#30d158] shadow-[0_0_6px_#30d158]' : 'bg-[#30d158]';
      statusTitle = mode === 'ytm-connected' ? 'YouTube Music Synced' : 'Extension Connected';
      statusDetail = mode === 'ytm-connected' ? ytm.title : 'Standalone Mode · YTM ready';
    } else if (ytm.available) {
      dotClass = 'bg-[#30d158]';
      statusTitle = 'Extension Connected';
      statusDetail = 'YouTube Music open · Idle';
    } else {
      dotClass = 'bg-[#ffd60a]';
      statusTitle = 'Extension Connected';
      statusDetail = 'YouTube Music unavailable';
    }
  }

  return (
    <div className="flex flex-col gap-1.5 rounded-[12px] bg-quinary/55 p-2.5" role="status">
      <button
        type="button"
        onClick={() => {
          onNavigate?.();
          setSetupOpen(true);
        }}
        className="flex w-full items-center gap-2 text-left hover:opacity-90"
        title="Open Desktop & Extension Connection Setup"
      >
        <span className={`size-2 shrink-0 rounded-full ${dotClass}`} aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="truncate type-caption-emphasized text-primary">{statusTitle}</p>
          <p className="truncate type-caption text-secondary">{statusDetail}</p>
        </div>
        <Plug size={13} className="shrink-0 text-secondary" />
      </button>

      {extensionConnected && !ytm.available && (
        <button
          type="button"
          onClick={() => void sendYtmCommand({ action: 'openTab' })}
          className="inline-flex items-center justify-center gap-1 rounded-[8px] bg-quinary px-2 py-1 type-caption-emphasized text-primary hover:opacity-90"
        >
          <span>Open YouTube Music</span>
          <ExternalLink size={11} />
        </button>
      )}

      {extensionConnected && ytm.available && Boolean(ytm.title) && (
        <button
          type="button"
          onClick={() => setMode(mode === 'ytm-connected' ? 'standalone' : 'ytm-connected')}
          className="inline-flex items-center justify-center gap-1.5 rounded-[8px] bg-quinary px-2 py-1 type-caption-emphasized text-primary hover:opacity-90"
        >
          <Radio size={12} className={mode === 'ytm-connected' ? 'text-[#30d158]' : 'text-secondary'} />
          <span>{mode === 'ytm-connected' ? 'Switch to Standalone' : 'Sync YouTube Music Tab'}</span>
        </button>
      )}
    </div>
  );
}
