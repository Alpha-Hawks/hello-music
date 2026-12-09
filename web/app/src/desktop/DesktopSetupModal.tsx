import {
  CheckCircle2,
  Chrome,
  Circle,
  Copy,
  ExternalLink,
  FolderOpen,
  Music2,
  PlugZap,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { STABLE_CHROME_EXTENSION_ID } from '@hellomusic/shared/bridge';
import { useYtAuth } from '@/extension/useYtAuth';
import {
  isTauriDesktop,
  openBundledExtensionFolder,
  openChromeExtensionsPage,
  openExternalDesktopUrl,
} from './tauriClient';
import { useDesktopConnection } from './useDesktopConnection';

const CHROME_WEB_STORE_URL = `https://chromewebstore.google.com/detail/hello-music/${STABLE_CHROME_EXTENSION_ID}`;

export function DesktopSetupModal() {
  const setupOpen = useDesktopConnection((s) => s.setupOpen);
  const completeSetup = useDesktopConnection((s) => s.completeSetup);
  const setSetupOpen = useDesktopConnection((s) => s.setSetupOpen);
  const nativeHostRegistered = useDesktopConnection((s) => s.nativeHostRegistered);
  const extensionConnected = useDesktopConnection((s) => s.extensionConnected);
  const extensionVersion = useDesktopConnection((s) => s.extensionVersion);
  const ytm = useDesktopConnection((s) => s.ytm);
  const refreshStatus = useDesktopConnection((s) => s.refreshStatus);
  const repairNativeHost = useDesktopConnection((s) => s.repairNativeHost);
  const sendYtmCommand = useDesktopConnection((s) => s.sendYtmCommand);
  const ytAuth = useYtAuth();

  const [copiedUrl, setCopiedUrl] = useState(false);
  const [openedFolder, setOpenedFolder] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!setupOpen) return null;

  const ytmReady = extensionConnected && (ytm.available || (ytAuth.state === 'ready' && ytAuth.auth.signedIn));
  const fullyConnected = extensionConnected && ytmReady;

  const handleOpenFolder = async () => {
    if (!isTauriDesktop()) return;
    try {
      const folder = await openBundledExtensionFolder();
      setOpenedFolder(folder);
      setStatusMessage(`Opened extension folder: ${folder}`);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const handleOpenChromeExtensions = async () => {
    const opened = await openChromeExtensionsPage().catch(() => false);
    if (!opened) {
      await navigator.clipboard?.writeText('chrome://extensions').catch(() => undefined);
      setCopiedUrl(true);
      setStatusMessage('Copied chrome://extensions — paste it into Google Chrome’s address bar.');
      setTimeout(() => setCopiedUrl(false), 3000);
    } else {
      setStatusMessage('Opened Google Chrome Extensions page.');
    }
  };

  const handleCopyExtensionsUrl = async () => {
    await navigator.clipboard?.writeText('chrome://extensions').catch(() => undefined);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 2500);
  };

  const handleOpenYoutubeMusic = async () => {
    if (extensionConnected) {
      await sendYtmCommand({ action: 'openTab' });
    } else {
      await openExternalDesktopUrl('https://music.youtube.com/');
    }
  };

  const handleVerifyConnection = async () => {
    setBusy(true);
    setStatusMessage(null);
    try {
      if (isTauriDesktop() && !nativeHostRegistered) {
        await repairNativeHost();
      }
      await refreshStatus();
      if (useDesktopConnection.getState().extensionConnected) {
        await sendYtmCommand({ action: 'requestState' });
      }
    } finally {
      setBusy(false);
    }
  };

  const steps = [
    {
      number: 1,
      title: 'Welcome to Hello Music Desktop',
      detail: nativeHostRegistered
        ? 'Installed locally on Windows · Native Messaging bridge registered automatically.'
        : 'Native Windows application ready. Click Verify below to register the Chrome bridge.',
      done: true,
      action: !nativeHostRegistered && isTauriDesktop() ? (
        <button
          type="button"
          onClick={() => void repairNativeHost()}
          className="rounded-pill bg-quinary px-3 py-1.5 type-callout-emphasized text-primary hover:opacity-90"
        >
          Register Bridge
        </button>
      ) : null,
    },
    {
      number: 2,
      title: 'Install Hello Music Chrome Extension',
      detail:
        'Install from the Chrome Web Store when published, or click Open Extension Folder to Load Unpacked from this installation.',
      done: extensionConnected || openedFolder !== null,
      action: (
        <div className="flex flex-wrap items-center gap-2">
          {isTauriDesktop() && (
            <button
              type="button"
              onClick={() => void handleOpenFolder()}
              className="inline-flex items-center gap-1.5 rounded-pill bg-key px-3 py-1.5 type-callout-emphasized text-white hover:opacity-95"
            >
              <FolderOpen size={14} />
              <span>Open Extension Folder</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void openExternalDesktopUrl(CHROME_WEB_STORE_URL)}
            className="inline-flex items-center gap-1.5 rounded-pill bg-quinary px-3 py-1.5 type-callout-emphasized text-primary hover:opacity-90"
          >
            <ExternalLink size={13} />
            <span>Chrome Web Store</span>
          </button>
        </div>
      ),
    },
    {
      number: 3,
      title: 'Open Chrome Extension Installation Page',
      detail: 'Open chrome://extensions in Google Chrome, turn on Developer mode (top-right), and click Load unpacked.',
      done: extensionConnected,
      action: (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleOpenChromeExtensions()}
            className="inline-flex items-center gap-1.5 rounded-pill bg-quinary px-3 py-1.5 type-callout-emphasized text-primary hover:opacity-90"
          >
            <Chrome size={14} />
            <span>Open chrome://extensions</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCopyExtensionsUrl()}
            className="inline-flex items-center gap-1.5 rounded-pill bg-quinary px-2.5 py-1.5 type-callout text-secondary hover:text-primary"
          >
            <Copy size={13} />
            <span>{copiedUrl ? 'Copied!' : 'Copy URL'}</span>
          </button>
        </div>
      ),
    },
    {
      number: 4,
      title: 'Enable the Extension',
      detail: extensionConnected
        ? `Hello Music Extension v${extensionVersion ?? '1.0.0'} is active and talking to the Desktop App.`
        : 'Ensure the Hello Music toggle is enabled on chrome://extensions.',
      done: extensionConnected,
      action: null,
    },
    {
      number: 5,
      title: 'Open YouTube Music',
      detail: ytm.available
        ? ytm.title
          ? `YouTube Music detected · Playing "${ytm.title}"`
          : 'YouTube Music tab is open in Chrome.'
        : 'Open music.youtube.com in Google Chrome so Hello Music can synchronize your playback.',
      done: ytm.available,
      action: (
        <button
          type="button"
          onClick={() => void handleOpenYoutubeMusic()}
          className="inline-flex items-center gap-1.5 rounded-pill bg-quinary px-3 py-1.5 type-callout-emphasized text-primary hover:opacity-90"
        >
          <Music2 size={14} />
          <span>Open YouTube Music</span>
        </button>
      ),
    },
    {
      number: 6,
      title: 'Connect Hello Music',
      detail: extensionConnected
        ? 'Native Messaging IPC bridge connected securely via Windows Named Pipe.'
        : 'Click Check Connection once the extension is enabled in Chrome.',
      done: extensionConnected,
      action: (
        <button
          type="button"
          onClick={() => void handleVerifyConnection()}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-pill bg-quinary px-3 py-1.5 type-callout-emphasized text-primary hover:opacity-90 disabled:opacity-50"
        >
          <RefreshCw size={13} className={busy ? 'animate-spin' : ''} />
          <span>Check Connection</span>
        </button>
      ),
    },
    {
      number: 7,
      title: 'Confirm Successful Connection',
      detail: fullyConnected
        ? 'Everything is connected! Hello Music Desktop is synchronized with Chrome & YouTube Music.'
        : extensionConnected
          ? 'Extension connected! Open YouTube Music anytime to mirror live tracks, or start playing right here in Standalone Mode.'
          : 'You can finish connecting Chrome above, or start listening right away in Standalone Mode.',
      done: fullyConnected,
      action: null,
    },
  ];

  return (
    <div
      className="fixed inset-0 z-[999] flex items-center justify-center bg-black/65 p-4 backdrop-blur-md"
      role="dialog"
      aria-modal="true"
      aria-labelledby="desktop-setup-title"
    >
      <div className="glass-pill relative flex max-h-[90vh] w-full max-w-[680px] flex-col overflow-hidden rounded-[22px] border border-white/10 shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-white/10 px-6 py-5">
          <div>
            <div className="inline-flex items-center gap-2 rounded-pill bg-key/15 px-2.5 py-1 type-caption-emphasized text-key">
              <Sparkles size={13} />
              <span>Hello Music for Windows</span>
            </div>
            <h2 id="desktop-setup-title" className="mt-2 type-title-1-emphasized text-primary">
              First-Time Desktop Setup
            </h2>
            <p className="mt-1 type-callout text-secondary">
              Connect the Hello Music Chrome Extension to synchronize your active YouTube Music session, or listen anytime
              in Standalone Mode.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setSetupOpen(false)}
            className="grid size-8 shrink-0 place-items-center rounded-full text-secondary hover:bg-quinary hover:text-primary"
            aria-label="Close setup"
          >
            <X size={18} />
          </button>
        </div>

        {/* Live Status Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-quinary/40 px-6 py-3">
          <div className="flex items-center gap-2.5">
            <span
              className={`size-2.5 rounded-full ${
                fullyConnected
                  ? 'bg-[#30d158] shadow-[0_0_8px_#30d158]'
                  : extensionConnected
                    ? 'bg-[#ffd60a]'
                    : 'bg-secondary/60'
              }`}
            />
            <span className="type-callout-emphasized text-primary">
              {fullyConnected
                ? 'Extension Connected · YouTube Music Ready'
                : extensionConnected
                  ? 'Extension Connected · Waiting for YouTube Music Tab'
                  : 'Extension Disconnected · Standalone Mode Active'}
            </span>
          </div>
          <span className="inline-flex items-center gap-1.5 type-caption text-secondary">
            <PlugZap size={13} />
            <span>ID: {STABLE_CHROME_EXTENSION_ID.slice(0, 10)}…</span>
          </span>
        </div>

        {/* 7 Guided Steps */}
        <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-6 py-4">
          {steps.map((step) => (
            <div
              key={step.number}
              className="flex items-start gap-3.5 rounded-[14px] bg-quinary/35 px-4 py-3 transition-colors"
            >
              <div className="mt-0.5 shrink-0">
                {step.done ? (
                  <CheckCircle2 size={20} className="text-[#30d158]" />
                ) : (
                  <Circle size={20} className="text-secondary/60" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="type-body-emphasized text-primary">
                    {step.number}. {step.title}
                  </p>
                </div>
                <p className="mt-0.5 type-callout text-secondary">{step.detail}</p>
                {step.action && <div className="mt-2.5">{step.action}</div>}
              </div>
            </div>
          ))}
          {statusMessage && (
            <p className="rounded-[10px] bg-quinary/60 px-3.5 py-2 type-caption text-secondary">{statusMessage}</p>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 px-6 py-4">
          <button
            type="button"
            onClick={completeSetup}
            className="rounded-pill bg-quinary px-4 py-2 type-body-reduced text-primary hover:opacity-90"
          >
            Continue in Standalone Mode
          </button>
          <button
            type="button"
            onClick={completeSetup}
            className="rounded-pill bg-key px-5 py-2 type-body-emphasized text-white hover:opacity-95"
          >
            {extensionConnected ? 'Finish & Start Listening' : 'Done for Now'}
          </button>
        </div>
      </div>
    </div>
  );
}
