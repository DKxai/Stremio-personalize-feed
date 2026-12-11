// Compare the same histories via FeedService, including each build's seed selection.
// The local metadata assumption models a warm profile. The candidate set is fixed.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const root = process.argv[3] || 'dist';
const { FeedService } = await import(pathToFileURL(resolve(root,'apps/api/services/feed.js')));
const { RecommendationEngine } = await import(pathToFileURL(resolve(root,'packages/recommendation/engine.js')));
const { genres, profiles } = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const titles = new Map(Object.entries(genres).map(([id, genres]) => [id, {
  id, genres, name: id, type: 'movie', year: 2010, releaseDate: '2010-01-01',
  quality: 0.7, popularity: 0.5, cast: [], directors: [], keywords: [],
}]));
const dcg = labels => labels.reduce((sum, label, i) => sum + label / Math.log2(i + 2), 0);
const scores = [];
const clock = () => new Date('2018-09-27T12:00:00Z');
for (const {labels, ...history} of profiles) {
  const cohort = Number(history.id) % 2 ? 'odd' : 'even';
  if (process.argv[4] && process.argv[4] !== cohort) continue;
  const profile = {...history, genres: [], favorites: [], version: 1};
  const candidates = Object.keys(labels).sort().map(id => titles.get(id));
  const service = new FeedService({
    mode: 'tmdb',
    candidates: async () => ({titles:candidates, revision:'held-out',source:'tmdb'}),
    resolve: async id => titles.get(id),
    cachedTitles: async ids => ids.map(id=>titles.get(id)),
  });
  // Use a fixed discovery day for both compiled builds.
  service.engine = new RecommendationEngine([], clock);
  const top = (await service.recommend(profile,'movie','recommended')).slice(0,8);
  await service.close();
  const hits = top.map(t=>labels[t.id]);
  const ideal = Object.values(labels).sort((a,b)=>b-a).slice(0,8);
  scores.push([dcg(hits)/dcg(ideal),hits.reduce((a,b)=>a+b,0)/8]);
}
if (!scores.length) throw new Error('No qualifying histories');
const mean = i => scores.reduce((sum,row)=>sum+row[i],0)/scores.length;
console.log(JSON.stringify({profiles:scores.length, ndcgAt8:mean(0), precisionAt8:mean(1), scores}));
