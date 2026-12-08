// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePlayer } from '@/state/player';
import { useKeyboardShortcuts } from './useKeyboardShortcuts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function ShortcutHarness() {
  useKeyboardShortcuts();
  return (
    <div>
      <button type="button" data-song-btn>
        Play Song
      </button>
      <input type="range" data-volume-slider />
      <input type="search" data-search-box />
      <div role="menu">
        <button type="button" role="menuitem" data-menu-item>
          Menu Action
        </button>
      </div>
    </div>
  );
}

describe('useKeyboardShortcuts — Space play/pause', () => {
  let container: HTMLDivElement;
  let root: Root;
  let togglePlaySpy: ReturnType<typeof vi.fn>;
  const originalTogglePlay = usePlayer.getState().togglePlay;

  beforeEach(async () => {
    togglePlaySpy = vi.fn();
    usePlayer.setState({ togglePlay: togglePlaySpy as unknown as () => void });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        <MemoryRouter>
          <ShortcutHarness />
        </MemoryRouter>,
      );
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    usePlayer.setState({ togglePlay: originalTogglePlay });
    vi.restoreAllMocks();
  });

  it('toggles play/pause on Space from document body, focused song buttons, and volume range sliders', () => {
    const bodyEvent = new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true });
    window.dispatchEvent(bodyEvent);
    expect(togglePlaySpy).toHaveBeenCalledTimes(1);
    expect(bodyEvent.defaultPrevented).toBe(true);

    const songBtn = container.querySelector('[data-song-btn]') as HTMLButtonElement;
    songBtn.focus();
    const btnEvent = new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true });
    songBtn.dispatchEvent(btnEvent);
    expect(togglePlaySpy).toHaveBeenCalledTimes(2);
    expect(btnEvent.defaultPrevented).toBe(true);

    const slider = container.querySelector('[data-volume-slider]') as HTMLInputElement;
    slider.focus();
    const sliderEvent = new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true });
    slider.dispatchEvent(sliderEvent);
    expect(togglePlaySpy).toHaveBeenCalledTimes(3);
    expect(sliderEvent.defaultPrevented).toBe(true);
  });

  it('ignores Space while typing in search inputs, inside open menus, or on key hold repeat', () => {
    const search = container.querySelector('[data-search-box]') as HTMLInputElement;
    search.focus();
    const searchEvent = new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true });
    search.dispatchEvent(searchEvent);
    expect(togglePlaySpy).not.toHaveBeenCalled();

    const menuItem = container.querySelector('[data-menu-item]') as HTMLButtonElement;
    menuItem.focus();
    const menuEvent = new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true });
    menuItem.dispatchEvent(menuEvent);
    expect(togglePlaySpy).not.toHaveBeenCalled();

    const repeatEvent = new KeyboardEvent('keydown', {
      key: ' ',
      code: 'Space',
      repeat: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(repeatEvent);
    expect(togglePlaySpy).not.toHaveBeenCalled();
  });
});
