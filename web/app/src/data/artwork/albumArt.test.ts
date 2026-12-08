import { describe, expect, it } from 'vitest';
import { appleAtMaxSize, artKey, coreTitle, extractSoundtrackName, youtubeOriginal } from './albumArt';

describe('extractSoundtrackName', () => {
  it('extracts movie / soundtrack titles from From-style brackets', () => {
    expect(extractSoundtrackName('Interval Bang (From "Jailer 2")')).toBe('Jailer 2');
    expect(extractSoundtrackName('Naatu Naatu [From \'RRR\']')).toBe('RRR');
    expect(extractSoundtrackName('Flowers')).toBeNull();
  });
});

describe('appleAtMaxSize', () => {
  it('asks Apple for its largest, least compressed rendition', () => {
    expect(appleAtMaxSize('https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/f5/93/8c/x/190295978075.jpg/100x100bb.jpg')).toBe(
      'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/f5/93/8c/x/190295978075.jpg/3000x3000bb-100.jpg',
    );
  });

  it('leaves URLs without a size template alone', () => {
    expect(appleAtMaxSize('https://example.com/cover.jpg')).toBeNull();
  });
});

describe('youtubeOriginal', () => {
  it('asks Google’s image CDN for the uploaded size', () => {
    expect(youtubeOriginal('https://lh3.googleusercontent.com/abc=w544-h544-l90-rj')).toBe('https://lh3.googleusercontent.com/abc=s0');
  });

  it('passes other hosts through', () => {
    expect(youtubeOriginal('https://i.ytimg.com/vi/x/maxresdefault.jpg')).toBe('https://i.ytimg.com/vi/x/maxresdefault.jpg');
  });
});

describe('coreTitle', () => {
  it('drops the credits services add in brackets', () => {
    expect(coreTitle('Dhurandhar - Title Track (From "Dhurandhar")')).toBe('Dhurandhar - Title Track');
    expect(coreTitle('Song (feat. Someone) [Official Audio]')).toBe('Song');
  });

  it('keeps edition words, which are different recordings', () => {
    expect(coreTitle('Yellow (Live)')).toBe('Yellow (Live)');
    expect(coreTitle('Song (Remix)')).toBe('Song (Remix)');
  });
});

describe('artKey', () => {
  it('folds case and punctuation so one song shares its cover', () => {
    expect(artKey({ title: 'Yellow!', artist: 'COLDPLAY', album: 'Parachutes' })).toBe(
      artKey({ title: 'yellow', artist: 'Coldplay', album: 'parachutes' }),
    );
  });
});
