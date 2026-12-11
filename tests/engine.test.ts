import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RecommendationEngine } from '../packages/recommendation/engine.js';
import { TITLES } from '../packages/metadata/fixtures.js';
import { CATALOGS } from '../packages/recommendation/catalogs.js';
import type { Profile } from '../packages/shared/types.js';

const profile = (id: string, genres: string[], favorites: string[] = []): Profile => ({ id, version: 1, genres, favorites, likes: [], dislikes: [], watched: [] });

test('different tastes produce different deterministic movie and series rankings', () => {
  const engine = new RecommendationEngine(TITLES);
  const sciFi = profile('science', ['Sci-Fi'], ['tt0816692']);
  const comedy = profile('comedy', ['Comedy', 'Romance'], ['tt0108778']);
  for (const type of ['movie', 'series'] as const) {
    const a = engine.recommend(sciFi, type, 'recommended').slice(0, 5).map(t => t.id);
    const b = engine.recommend(comedy, type, 'recommended').slice(0, 5).map(t => t.id);
    assert.notDeepEqual(a, b);
    assert.deepEqual(engine.recommend(sciFi, type, 'recommended').slice(0, 5).map(t => t.id), a);
  }
});

test('all strategies exclude favorites, watched titles and dislikes, without duplicate IDs', () => {
  const engine = new RecommendationEngine(TITLES);
  const p = profile('one', ['Sci-Fi'], ['tt0816692']);
  p.dislikes = ['tt1375666']; p.watched = ['tt0133093'];
  for (const catalog of CATALOGS) for (const type of ['movie', 'series'] as const) {
    const results = engine.recommend(p, type, catalog.id);
    assert.equal(new Set(results.map(t => t.id)).size, results.length);
    assert(results.every(t => t.type === type && ![...p.dislikes, ...p.favorites, ...p.watched].includes(t.id)));
  }
});

test('Because requires a seed, genre row matches selected genres, gems use the fixture threshold', () => {
  const engine = new RecommendationEngine(TITLES);
  const p = profile('p', ['Comedy']);
  assert.deepEqual(engine.recommend(p, 'movie', 'because'), []);
  assert(engine.recommend(p, 'movie', 'genres').every(t => t.genres.includes('Comedy')));
  assert(engine.recommend(p, 'movie', 'gems').every(t => t.popularity <= 0.45));
  assert(engine.recommend({ ...p, version: 2, favorites: ['tt0107048'] }, 'movie', 'because').length > 0);
});

test('cache reuses a ranking only for the same profile and version', () => {
  const engine = new RecommendationEngine(TITLES);
  const p = profile('v', ['Sci-Fi']);
  const first = engine.recommend(p, 'movie', 'recommended');
  assert.strictEqual(engine.recommend(p, 'movie', 'recommended'), first);
  const changed = engine.recommend({ ...p, version: 2, dislikes: [first[0]!.id] }, 'movie', 'recommended');
  assert(!changed.some(t => t.id === first[0]!.id));
});

test('weekly trends prioritize selected platforms, keeping one result per IMDb ID', () => {
  const template = TITLES.find(title => title.type === 'movie')!;
  const netflix = { ...template, id: 'tt7000001', weeklyTrend: 0.4, providers: ['Netflix Standard with Ads'] };
  const shared = { ...template, id: 'tt7000002', weeklyTrend: 0.6, providers: ['Disney Plus', 'Netflix'] };
  const disney = { ...template, id: 'tt7000003', weeklyTrend: 0.8, providers: ['Disney Plus'] };
  const max = { ...template, id: 'tt7000004', weeklyTrend: 1, providers: ['HBO Max'] };
  const engine = new RecommendationEngine([max, disney, netflix, shared, shared]);
  const p = { ...profile('trending', []), platforms: ['max', 'disney', 'netflix'] };
  assert.deepEqual(engine.recommend(p, 'movie', 'trending').map(title => title.id), [shared.id, netflix.id, disney.id, max.id]);
  const withoutNetflix = { ...p, version: 2, platforms: ['max', 'disney'] };
  assert.deepEqual(engine.recommend(withoutNetflix, 'movie', 'trending').map(title => title.id), [disney.id, shared.id, max.id]);
});

test('Vietnam midnight rotates qualified discoveries into the first screen without losing strong matches', () => {
  const template = TITLES.find(title => title.type === 'movie')!;
  const titles = Array.from({ length: 30 }, (_, i) => ({
    ...template,
    id: 'tt' + (7_000_000 + i),
    releaseDate: '2026-10-01',
    genres: ['Drama'],
    quality: 0.9 - i / 200,
  }));
  let now = new Date('2026-11-15T16:59:00Z');
  const engine = new RecommendationEngine(titles, () => now);
  const p = profile('rotation', ['Drama']);
  const before = engine.recommend(p, 'movie', 'recommended');
  assert.strictEqual(engine.recommend(p, 'movie', 'recommended'), before);
  now = new Date('2026-11-15T17:01:00Z');
  const after = engine.recommend(p, 'movie', 'recommended');
  assert.deepEqual(after.slice(0, 2), before.slice(0, 2));
  const previousIds = new Set(before.slice(0, 8).map(title => title.id));
  assert.equal(after.slice(0, 8).filter(title => !previousIds.has(title.id)).length, 3);
  assert.equal(new Set(after.map(title => title.id)).size, titles.length);
  const disliked = after[2]!;
  assert(!engine.recommend({ ...p, version: 2, dislikes: [disliked.id] }, 'movie', 'recommended').includes(disliked));
});

test('changing the only preferred country changes which comparable films lead the feed', () => {
  const template = TITLES.find(title => title.type === 'movie')!;
  const jp = { ...template, id: 'tt7000001', originCountries: ['JP'], isAnime: false };
  const kr = { ...template, id: 'tt7000002', originCountries: ['KR'], isAnime: false };
  const engine = new RecommendationEngine([jp, kr]);
  const p = profile('origins', jp.genres);
  assert.equal(engine.recommend({ ...p, preferredOrigins: ['JP'] }, 'movie', 'recommended')[0]?.id, jp.id);
  assert.equal(engine.recommend({ ...p, version: 2, preferredOrigins: ['KR'] }, 'movie', 'recommended')[0]?.id, kr.id);
});

test('language preference boosts original-language titles independently of production country', () => {
  const template = TITLES.find(title => title.type === 'movie')!;
  const english = { ...template, id: 'tt7000001', originalLanguage: 'en', originCountries: ['AU'] };
  const korean = { ...template, id: 'tt7000002', originalLanguage: 'ko', originCountries: ['KR'] };
  const engine = new RecommendationEngine([english, korean]);
  const p = { ...profile('language', template.genres), preferredOrigins: [] };
  assert.equal(engine.recommend({ ...p, preferredLanguages: ['en'] }, 'movie', 'recommended')[0]?.id, english.id);
  assert.equal(engine.recommend({ ...p, version: 2, preferredLanguages: ['ko'] }, 'movie', 'recommended')[0]?.id, korean.id);
});

test('dislike-only history lowers related titles even without an explicit preferred genre', () => {
  const template = TITLES.find(t => t.type === 'movie')!;
  const title = (n: number, genre: string) => ({...template, id: 'tt' + (7000000+n), genres:[genre], cast:[], directors:[], keywords:[]});
  const horror = title(1,'Horror'), comedy = title(2,'Comedy'), disliked = title(3,'Horror');
  const p = {...profile('dislike-only', []), dislikes:[disliked.id]};
  const engine = new RecommendationEngine([horror, comedy, disliked]);
  assert.deepEqual(engine.recommend(p, 'movie', 'recommended').map(t=>t.id), [comedy.id,horror.id]);
});

test('a closely matched secondary interest surfaces before repeated primary-genre results', () => {
  const template = TITLES.find(t => t.type === 'movie')!;
  const options = Array.from({length:6}, (_,i) => ({...template, id:'tt'+(7200000+i), genres:[i<5?'Drama':'Comedy'], quality:i<5?.9:.65}));
  const p = profile('two-interests',['Drama','Comedy']);
  const result = new RecommendationEngine(options).recommend(p,'movie','recommended');
  assert.equal(result[0]?.genres[0],'Drama');
  assert.equal(result[1]?.genres[0],'Comedy');
});

test('recommended explains matching directors and repeated themes without counting one title twice',()=>{
  const film = {...TITLES.find(t=>t.type==='movie')!, directors:[], keywords:[]};
  const liked = {...film,id:'tt7100001',directors:['A'],keywords:['space','space']};
  const other = {...film,id:'tt7100002',keywords:['space']};
  const director = {...film,id:'tt7100003',directors:['A']};
  const theme = {...film,id:'tt7100004',keywords:['space']};
  const engine = new RecommendationEngine([liked,other,director,theme]);
  const p = {...profile('themes',[]),likes:[liked.id],watched:[liked.id]};
  const first = engine.recommend(p,'movie','recommended');
  assert.match(first.find(t=>t.id===director.id)?.activityNote ?? '',/đạo diễn.*A/);
  assert.doesNotMatch(first.find(t=>t.id===theme.id)?.activityNote ?? '',/space/);
  const next = engine.recommend({...p,version:2,likes:[liked.id,other.id]},'movie','recommended');
  assert.match(next.find(t=>t.id===theme.id)?.activityNote ?? '',/Chủ đề.*space/);
});
