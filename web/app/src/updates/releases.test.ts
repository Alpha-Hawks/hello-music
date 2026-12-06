import { describe, expect, it } from 'vitest';
import { compareVersions, isLive, offerFrom, parseVersion, shouldPrompt } from './releases';

const status = (latest: Record<string, unknown> | null, requiredVersion = '') => ({ platform: 'web', latest, requiredVersion });

const release = {
  id: 'web-1.0.1',
  platform: 'web',
  version: '1.0.1',
  title: 'Premium Music Experience',
  description: 'Big one.',
  features: ['High-resolution artwork', '  ', 'Better lyrics', 42],
  mandatory: false,
  published: true,
};

describe('versions', () => {
  it('compares numerically, not as text', () => {
    expect(compareVersions('1.0.10', '1.0.9')).toBe(1);
    expect(compareVersions('v2.0.0', '1.10.2')).toBe(1);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
    expect(compareVersions('1.0.0', '1.0.1')).toBe(-1);
  });

  it('refuses anything that is not x.y.z', () => {
    expect(parseVersion('1.0')).toBeNull();
    expect(parseVersion('1.0.0-beta')).toBeNull();
    expect(compareVersions('latest', '1.0.0')).toBeNaN();
  });
});

describe('offerFrom', () => {
  it('offers a newer release with its own features, blanks and junk dropped', () => {
    const offer = offerFrom(status(release), '1.0.0')!;
    expect(offer.version).toBe('1.0.1');
    expect(offer.title).toBe('Premium Music Experience');
    expect(offer.features).toEqual(['High-resolution artwork', 'Better lyrics']);
    expect(offer.mandatory).toBe(false);
  });

  it('offers nothing for the same, an older or a malformed release', () => {
    expect(offerFrom(status(release), '1.0.1')).toBeNull();
    expect(offerFrom(status(release), '1.2.0')).toBeNull();
    expect(offerFrom(status(null), '1.0.0')).toBeNull();
    expect(offerFrom(status({ ...release, version: 'soon' }), '1.0.0')).toBeNull();
    expect(offerFrom('<html>bad gateway</html>', '1.0.0')).toBeNull();
    expect(offerFrom(null, '1.0.0')).toBeNull();
  });

  it('makes the update mandatory when this build is below the required version', () => {
    expect(offerFrom(status(release, '1.0.1'), '1.0.0')!.mandatory).toBe(true);
    // Already at the required version: the newer release stays optional.
    expect(offerFrom(status({ ...release, version: '1.1.0' }, '1.0.1'), '1.0.1')!.mandatory).toBe(false);
    expect(offerFrom(status({ ...release, mandatory: true }), '1.0.0')!.mandatory).toBe(true);
  });
});

describe('shouldPrompt', () => {
  const offer = offerFrom(status(release), '1.0.0')!;

  it('pops up once per version until dismissed', () => {
    expect(shouldPrompt(offer, {}, 1000)).toBe(true);
    expect(shouldPrompt(offer, { dismissedVersion: '1.0.1' }, 1000)).toBe(false);
    // Dismissing 1.0.1 does not hide 1.0.2.
    expect(shouldPrompt({ ...offer, version: '1.0.2' }, { dismissedVersion: '1.0.1' }, 1000)).toBe(true);
  });

  it('comes back after Remind Me Later runs out', () => {
    const memory = { snoozedVersion: '1.0.1', snoozedUntil: 5000 };
    expect(shouldPrompt(offer, memory, 4999)).toBe(false);
    expect(shouldPrompt(offer, memory, 5000)).toBe(true);
  });

  it('always shows a mandatory update', () => {
    expect(shouldPrompt({ ...offer, mandatory: true }, { dismissedVersion: '1.0.1', snoozedVersion: '1.0.1', snoozedUntil: 1e15 }, 0)).toBe(true);
  });
});

describe('isLive', () => {
  it('waits for the deployed build to reach the release', () => {
    expect(isLive('1.0.0', '1.0.1')).toBe(false);
    expect(isLive('1.0.1', '1.0.1')).toBe(true);
    expect(isLive('1.0.2', '1.0.1')).toBe(true);
    expect(isLive(undefined, '1.0.1')).toBe(false);
  });
});
