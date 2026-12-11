"""Prepare strictly later, explicitly rated candidates from a GroupLens latest-small or 1M ZIP."""
import csv
import io
import json
import sys
import zipfile
from collections import defaultdict

with zipfile.ZipFile(sys.argv[1]) as archive:
    def rows(name):
        with archive.open('ml-latest-small/' + name + '.csv') as raw:
            yield from csv.DictReader(io.TextIOWrapper(raw, encoding='utf-8-sig'))

    users = defaultdict(list)
    if 'ml-1m/movies.dat' in archive.namelist():
        def records(file):
            with archive.open('ml-1m/' + file + '.dat') as raw:
                for line in raw:
                    yield line.decode('latin1').rstrip().split('::')
        genres = {movie: labels.split('|') for movie, _, labels in records('movies')}
        for user, movie, rating, at in records('ratings'):
            if movie in genres:
                users[user].append((int(at), movie, float(rating)))
    else:
        imdb = {r['movieId']: 'tt' + r['imdbId'] for r in rows('links')}
        genres = {imdb[r['movieId']]: r['genres'].split('|') for r in rows('movies')
                  if r['movieId'] in imdb and r['genres'] != '(no genres listed)'}
        for row in rows('ratings'):
            title = imdb.get(row['movieId'])
            if title in genres:
                users[row['userId']].append((int(row['timestamp']), title, float(row['rating'])))

extended = '--history' in sys.argv
like_limit, dislike_limit, watch_limit = (64, 24, 40) if extended else (8, 4, 8)
profiles = []
for user, events in users.items():
    events.sort()
    cutoff = events[len(events) * 4 // 5][0]
    past = [(title, rating) for at, title, rating in reversed(events) if at < cutoff]
    future = [(title, rating) for at, title, rating in events if at >= cutoff]
    labels = {title: int(rating >= 4) for title, rating in future}
    if len(past) < 8 or len(labels) < 8 or len(set(labels.values())) < 2:
        continue
    profiles.append(dict(id=user, likes=[t for t, r in past if r >= 4][:like_limit],
                         dislikes=[t for t, r in past if r <= 2][:dislike_limit],
                         watched=[t for t, r in past if 2 < r < 4][:watch_limit], labels=labels))
json.dump(dict(genres=genres, profiles=profiles), sys.stdout)
