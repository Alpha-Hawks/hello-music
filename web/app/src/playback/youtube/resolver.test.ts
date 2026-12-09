import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiResponse, Innertube } from 'youtubei.js/web';

const { mintMock, resetSignedMock } = vi.hoisted(() => ({
  mintMock: vi.fn(async (id: string) => `po:${id}`),
  resetSignedMock: vi.fn(),
}));

vi.mock('./botguard', () => ({
  botguard: {
    mint: mintMock,
    init: vi.fn(async () => undefined),
    coldStartToken: vi.fn(async (id: string) => `cold:${id}`),
  },
}));

vi.mock('./innertube', () => ({
  resetSignedInnertube: resetSignedMock,
}));

import {
  CLIENT_ORDER,
  clientsFor,
  excludeClient,
  isAuthOrAgeGate,
  onSessionChanged,
  playerRequest,
  resolvePlayer,
  UnplayableError,
  unplayableReason,
} from './resolver';

function fakeInnertube(opts: {
  visitorData?: string;
  datasyncId?: string;
  loggedIn?: boolean;
  execute?: (endpoint: string, payload: Record<string, unknown>) => Promise<ApiResponse>;
}): Innertube {
  const yt = {
    session: {
      logged_in: opts.loggedIn ?? false,
      context: {
        client: {
          ...(opts.visitorData ? { visitorData: opts.visitorData } : {}),
        },
      },
      player: { signature_timestamp: 20000 },
    },
    actions: {
      execute: vi.fn(
        opts.execute ??
          (async () =>
            ({
              success: true,
              status_code: 200,
              data: {
                playabilityStatus: { status: 'OK' },
                streamingData: {
                  serverAbrStreamingUrl: 'https://rr1---sn-test.googlevideo.com/videoplayback',
                  adaptiveFormats: [],
                },
              },
            }) as unknown as ApiResponse),
      ),
    },
    ...(opts.datasyncId ? { __datasyncId: opts.datasyncId } : {}),
  };
  return yt as unknown as Innertube;
}

describe('YouTube player resolver auth, bot-gate & exclusion handling', () => {
  beforeEach(() => {
    onSessionChanged();
    mintMock.mockClear();
    resetSignedMock.mockClear();
  });

  it('recognizes LOGIN_REQUIRED, bot checks, and age restrictions as auth/age gates', () => {
    expect(isAuthOrAgeGate('LOGIN_REQUIRED', 'Sign in to confirm you’re not a bot')).toBe(true);
    expect(isAuthOrAgeGate('UNPLAYABLE', 'Sign in to confirm your age')).toBe(true);
    expect(isAuthOrAgeGate('LOGIN_REQUIRED', 'This video may be inappropriate for some users.')).toBe(true);
    expect(isAuthOrAgeGate('ERROR', 'This video is unavailable')).toBe(false);
  });

  it('flags anonymous "Sign in to confirm you’re not a bot" with UnplayableError(ageGated=true) and does not cache a 10-minute lockout', async () => {
    const yt = fakeInnertube({
      visitorData: 'anon-visitor',
      execute: async () =>
        ({
          success: true,
          status_code: 200,
          data: {
            playabilityStatus: {
              status: 'LOGIN_REQUIRED',
              reason: 'Sign in to confirm you’re not a bot',
            },
          },
        }) as unknown as ApiResponse,
    });

    await expect(resolvePlayer(yt, 'bot_track_1', new Set(), false)).rejects.toMatchObject({
      name: 'UnplayableError',
      ageGated: true,
    });
    // Must not cache a 10-minute permanent unplayable verdict for auth/bot gates
    expect(unplayableReason('bot_track_1', false)).toBeNull();
  });

  it('binds signed-in WebPO poToken to datasyncId and never leaks anonymous visitorData', async () => {
    const signedWithDatasync = fakeInnertube({
      loggedIn: true,
      visitorData: 'should-not-be-used',
      datasyncId: '109876543210',
    });

    await playerRequest(signedWithDatasync, 'vid_1', 'YTMUSIC', undefined, true);
    expect(mintMock).toHaveBeenCalledWith('109876543210');
    expect(mintMock).not.toHaveBeenCalledWith('should-not-be-used');

    mintMock.mockClear();
    const signedWithoutDatasync = fakeInnertube({
      loggedIn: true,
      visitorData: 'anon-visitor-leak',
    });

    await playerRequest(signedWithoutDatasync, 'vid_2', 'YTMUSIC', undefined, true);
    expect(mintMock).not.toHaveBeenCalled();
  });

  it('recovers when all clients were previously excluded instead of failing with "No YouTube client would play this track"', async () => {
    const videoId = 'locked_out_track';
    for (const client of CLIENT_ORDER) {
      excludeClient(videoId, client, 'previous transient failure', true);
    }
    expect(clientsFor(videoId, true)).toEqual([]);

    const yt = fakeInnertube({ loggedIn: true, datasyncId: 'ds_123' });
    const resolved = await resolvePlayer(yt, videoId, new Set(), true);
    expect(resolved.videoId).toBe(videoId);
    expect(resolved.signed).toBe(true);
    expect(resolved.client).toBe('YTMUSIC');
  });

  it('clears exclusions, permanent verdicts, and resets signed InnerTube on session change', async () => {
    excludeClient('track_x', 'YTMUSIC', 'old refusal', false);
    const yt = fakeInnertube({
      execute: async () =>
        ({
          success: true,
          status_code: 200,
          data: {
            playabilityStatus: {
              status: 'UNPLAYABLE',
              reason: 'This video is private',
            },
          },
        }) as unknown as ApiResponse,
    });
    await expect(resolvePlayer(yt, 'private_track', new Set(), false)).rejects.toBeInstanceOf(UnplayableError);
    expect(unplayableReason('private_track', false)).toBe('This track is private');

    onSessionChanged();
    expect(unplayableReason('private_track', false)).toBeNull();
    expect(clientsFor('track_x', false)).toContain('YTMUSIC');
    expect(resetSignedMock).toHaveBeenCalledTimes(1);
  });
});
