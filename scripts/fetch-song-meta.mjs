/**
 * Tải sẵn ảnh bìa và thông tin ca sĩ cho cả kho bài vào public/song-meta.json.
 * Chạy lại được: chỉ tra những bài/ca sĩ chưa có. iTunes giới hạn khoảng 20 lượt mỗi phút.
 *
 *   node scripts/fetch-song-meta.mjs                  tra phần còn thiếu
 *   node scripts/fetch-song-meta.mjs --retry-missing  tra lại cả những bài có file nhạc mà chưa có ảnh
 *   node scripts/fetch-song-meta.mjs --artists        chỉ tra ca sĩ
 *   thêm --seconds=540 để tự dừng và lưu trước khi hết giờ
 */
import { readFile, writeFile } from 'node:fs/promises';
import { UNIQUE_KARAOKE_SONGS } from '../karaoke-data.js';
import { findArtist, findTrack, foldName, splitArtists } from '../song-meta.js';

const OUTPUT = new URL('../public/song-meta.json', import.meta.url);
const read = async (url, fallback) => { try { return JSON.parse(await readFile(url, 'utf8')); } catch { return fallback; } };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const args = process.argv.slice(2);
const budget = Number(args.find((arg) => arg.startsWith('--seconds='))?.split('=')[1]) || Infinity;
const startedAt = Date.now();
const outOfTime = () => (Date.now() - startedAt) / 1000 > budget;

const meta = await read(OUTPUT, { songs: {}, artists: {} });
const audio = (await read(new URL('../public/audio-manifest.json', import.meta.url), { entries: {} })).entries;
const save = () => writeFile(OUTPUT, `${JSON.stringify(meta)}\n`);

async function patient(task) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try { return await task(); } catch (error) {
      if (attempt === 3) { console.warn('bỏ qua:', error.message); return undefined; }
      await sleep(error.status === 403 || error.status === 429 ? 60000 : 5000);
    }
  }
  return undefined;
}

// Bài có file nhạc đi trước.
const songs = [...UNIQUE_KARAOKE_SONGS].sort((a, b) => Number(Boolean(audio[b.songId])) - Number(Boolean(audio[a.songId])));
// Đánh dấu bài đã tra lại để chạy tiếp lần sau không làm lại từ đầu.
const retried = new Set(meta.retried || []);
let done = 0;
for (const song of args.includes('--artists') ? [] : songs) {
  done += 1;
  const entry = audio[song.songId];
  const retry = args.includes('--retry-missing') && meta.songs[song.songId] === null && entry && !retried.has(song.songId);
  if (song.songId in meta.songs && !retry) continue;
  if (outOfTime()) break;
  const found = await patient(() => findTrack({ title: song.title, artist: song.artist || entry?.artist || '', duration: entry?.durationSeconds || 0, hint: entry?.sourceFile || '' }));
  if (retry && found !== undefined) { retried.add(song.songId); meta.retried = [...retried]; }
  if (found !== undefined) meta.songs[song.songId] = found;
  if (done % 10 === 0) { await save(); console.log(`bài ${done}/${songs.length}, có ảnh ${Object.values(meta.songs).filter(Boolean).length}`); }
  await sleep(3100);
}
await save();

const names = new Map();
for (const song of UNIQUE_KARAOKE_SONGS) {
  const first = splitArtists(meta.songs[song.songId]?.artist || song.artist || '')[0];
  if (first) names.set(foldName(first), first);
}
let looked = 0;
for (const [key, name] of names) {
  if (key in meta.artists) continue;
  if (outOfTime()) break;
  const found = await patient(() => findArtist(name));
  if (found !== undefined) meta.artists[key] = found;
  if ((looked += 1) % 10 === 0) await save();
  await sleep(1200);
}
await save();
const left = [...names.keys()].filter((key) => !(key in meta.artists)).length;
console.log(`xong: ${Object.values(meta.songs).filter(Boolean).length} bài có ảnh, ${Object.values(meta.artists).filter(Boolean).length} ca sĩ có giới thiệu, còn ${left} ca sĩ chưa tra`);
