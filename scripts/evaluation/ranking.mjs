// Build first. Optionally pass another checkout's compiled engine as argument 3.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const { RecommendationEngine } = await import(pathToFileURL(resolve(process.argv[3] || 'dist/packages/recommendation/engine.js')));
const { genres, profiles } = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const titles = new Map(Object.entries(genres).map(([id, genres]) => [id, {
  id, genres, name: id, type: 'movie', year: 2010, releaseDate: '2010-01-01',
  quality: 0.7, popularity: 0.5, cast: [], directors: [], keywords: [],
}]));
const engine = new RecommendationEngine([], () => new Date('2018-09-27T12:00:00Z'));
const dcg = labels => labels.reduce((sum, label, i) => sum + label / Math.log2(i + 2), 0);
const scores = profiles.map(({labels, ...history}) => {
  const profile = {...history, genres: [], favorites: [], version: 1};
  const seeds = [...profile.likes, ...profile.dislikes, ...profile.watched].map(id => titles.get(id));
  const candidates = Object.keys(labels).sort().map(id => titles.get(id));
  const top = engine.recommend(profile, 'movie', 'recommended', candidates, seeds).slice(0, 8);
  return dcg(top.map(t => labels[t.id])) / dcg(Object.values(labels).sort((a,b) => b-a).slice(0,8));
});
console.log(JSON.stringify({profiles:scores.length, ndcgAt8:scores.reduce((a,b)=>a+b,0)/scores.length, scores}));
