// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import {
  filterSearchSuggestions,
  filterSuggestedCategories,
  filterSuggestedShelves,
  filterSuggestedTracks,
  isExcludedChristianTrack,
} from './suggestionFilter';
import { extractIndividualSongsFromShelves, partitionMixedHomeSongs } from './languageDiscovery';
import { extendStation } from '@/playback/queue/builder';
import type { CategoryGroup, MusicItem, Shelf, Track } from './types';

function makeTrack(videoId: string, title: string, artist: string, album: string | null = null): Track {
  return {
    videoId,
    title,
    artists: [{ name: artist, id: null }],
    album: album ? { name: album, id: null } : null,
    durationSec: 210,
    explicit: false,
    thumbnail: null,
    index: null,
    plays: null,
  };
}

function makeItem(id: string, title: string, subtitle: string, artist: string): MusicItem {
  return {
    kind: 'song',
    id,
    title,
    subtitle,
    artists: [{ name: artist, id: null }],
    album: null,
    thumbnail: null,
    wide: false,
    durationSec: 210,
    explicit: false,
  };
}

describe('Christian song suggestion filter (Web)', () => {
  it('removes Christian, Gospel, Worship, and regional Christian songs while keeping secular songs', () => {
    const tracks = [
      makeTrack('ok-1', 'Naatu Naatu', 'Rahul Sipligunj', 'RRR'),
      makeTrack('bad-1', 'Yesayya Naa Pranama', 'Hosanna Ministries'),
      makeTrack('bad-2', 'Oceans (Where Feet May Fail)', 'Hillsong UNITED', 'Zion'),
      makeTrack('bad-3', 'Telugu Christian Worship Song 2026', 'Calvary Temple'),
      makeTrack('bad-4', 'యేసయ్య నీ ప్రేమ', 'Telugu Gospel Choir'),
      makeTrack('bad-5', 'Way Maker', 'Sinach', 'Praise & Worship'),
      makeTrack('bad-6', 'Yeshu Masih Tere Bina', 'Sheldon Bangera'),
      makeTrack('ok-2', 'Take Me to Church', 'Hozier', 'Hozier'),
      makeTrack('ok-3', 'Adiós Amor', 'Christian Nodal', 'Me Dejé Llevar'),
      makeTrack('ok-4', 'Beautiful', 'Christina Aguilera', 'Stripped'),
      makeTrack('ok-5', 'Chaleya', 'Arijit Singh', 'Jawan'),
    ];

    const filtered = filterSuggestedTracks(tracks);
    expect(filtered.map((t) => t.videoId)).toEqual(['ok-1', 'ok-2', 'ok-3', 'ok-4', 'ok-5']);
    expect(isExcludedChristianTrack(tracks[1]!)).toBe(true);
    expect(isExcludedChristianTrack(tracks[7]!)).toBe(false);
    expect(isExcludedChristianTrack(tracks[8]!)).toBe(false);
  });

  it('drops Christian/Gospel shelves, individual Christian items, and Moods & Genres categories', () => {
    const shelves: Shelf[] = [
      {
        title: 'Christian & Gospel',
        strapline: null,
        layout: 'square',
        seeAll: null,
        items: [makeItem('c1', 'Amazing Grace', 'Gospel Choir', 'Gospel Choir')],
      },
      {
        title: 'Trending Telugu',
        strapline: null,
        layout: 'tracks',
        seeAll: null,
        items: [
          makeItem('t1', 'Butta Bomma', 'Armaan Malik', 'Armaan Malik'),
          makeItem('t2', 'Yesu Prabhu Song', 'Hosanna Ministries', 'Hosanna Ministries'),
          makeItem('t3', 'Samajavaragamana', 'Sid Sriram', 'Sid Sriram'),
        ],
      },
    ];

    const keptShelves = filterSuggestedShelves(shelves);
    expect(keptShelves).toHaveLength(1);
    expect(keptShelves[0]?.title).toBe('Trending Telugu');
    expect(keptShelves[0]?.items.map((i) => i.id)).toEqual(['t1', 't3']);

    const extracted = extractIndividualSongsFromShelves(shelves);
    expect(extracted.map((t) => t.videoId)).toEqual(['t1', 't3']);

    const partitioned = partitionMixedHomeSongs([
      makeTrack('a1', 'Blinding Lights', 'The Weeknd'),
      makeTrack('a2', 'Praise The Lord Jesus', 'Worship Band'),
    ]);
    expect(partitioned.madeForYou.map((t) => t.videoId)).toEqual(['a1']);

    const categories: CategoryGroup[] = [
      {
        title: 'Genres',
        categories: [
          { title: 'Pop', color: '#fff', link: { browseId: 'b1', params: null } },
          { title: 'Christian & Gospel', color: '#fff', link: { browseId: 'b2', params: null } },
          { title: 'Tollywood', color: '#fff', link: { browseId: 'b3', params: null } },
        ],
      },
    ];
    const keptCats = filterSuggestedCategories(categories);
    expect(keptCats[0]?.categories.map((c) => c.title)).toEqual(['Pop', 'Tollywood']);
  });

  it('prevents Christian songs from being appended by AutoPlay radio or unprompted search suggestions', () => {
    const seed = makeTrack('seed-1', 'Kesariya', 'Arijit Singh', 'Brahmastra');
    const radio = extendStation(
      [seed],
      [
        { track: makeTrack('r1', 'Yeshu Tere Naam', 'Amit Kamble'), isVideo: false },
        { track: makeTrack('r2', 'Apna Bana Le', 'Arijit Singh'), isVideo: false },
        { track: makeTrack('r3', 'Goodness of God', 'Bethel Music'), isVideo: false },
      ],
      10,
      false,
    );
    expect(radio.map((t) => t.videoId)).toEqual(['r2']);

    const unprompted = filterSearchSuggestions('telugu', {
      queries: [
        { text: 'telugu hit songs', typed: 'telugu', rest: ' hit songs' },
        { text: 'telugu christian songs', typed: 'telugu', rest: ' christian songs' },
        { text: 'telugu melody songs', typed: 'telugu', rest: ' melody songs' },
      ],
      items: [
        makeItem('s1', 'Naatu Naatu', 'Rahul Sipligunj', 'Rahul Sipligunj'),
        makeItem('s2', 'Yesayya Song', 'Hosanna Ministries', 'Hosanna Ministries'),
      ],
    });
    expect(unprompted.queries.map((q) => q.text)).toEqual(['telugu hit songs', 'telugu melody songs']);
    expect(unprompted.items.map((i) => i.id)).toEqual(['s1']);
  });
});
