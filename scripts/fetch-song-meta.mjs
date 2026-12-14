/**
 * Tải sẵn ảnh bìa và thông tin ca sĩ cho cả kho bài vào public/song-meta.json.
 * Chạy lại được: chỉ tra những bài/ca sĩ chưa có. iTunes giới hạn khoảng 20 lượt mỗi phút.
 *
 *   node scripts/fetch-song-meta.mjs                  tra phần còn thiếu
 *   node scripts/fetch-song-meta.mjs --retry-missing  tra lại cả bài/ảnh ca sĩ lần trước không tìm được
 *   node scripts/fetch-song-meta.mjs --artists        chỉ tra ca sĩ (giới thiệu và ảnh)
 *   node scripts/fetch-song-meta.mjs --photos         chỉ tra ảnh ca sĩ rõ nét (Apple Music)
 *   thêm --seconds=540 để tự dừng và lưu trước khi hết giờ
 */
import { readFile, writeFile } from 'node:fs/promises';
import { UNIQUE_KARAOKE_SONGS } from '../karaoke-data.js';
import { findArtist, findArtistPhoto, findTrack, foldName, isArtistPhoto, splitArtists } from '../song-meta.js';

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

// Có lúc một yêu cầu treo mà Node không còn gì để chờ nên thoát ngang (mã 13): tự đặt hạn chờ.
function withDeadline(promise, ms = 90000) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('quá hạn chờ'), { late: true })), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

async function patient(task) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try { return await withDeadline(task()); } catch (error) {
      if (attempt === 3 || error.late) { console.warn('bỏ qua:', error.message); return undefined; }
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
const photosOnly = args.includes('--photos');
for (const song of args.includes('--artists') || photosOnly ? [] : songs) {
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
for (const [key, name] of photosOnly ? [] : names) {
  if (key in meta.artists) continue;
  if (outOfTime()) break;
  const found = await patient(() => findArtist(name));
  if (found !== undefined) meta.artists[key] = found;
  if ((looked += 1) % 10 === 0) await save();
  await sleep(1200);
}
await save();

// Ảnh ca sĩ cho mọi người xuất hiện trong kho (kể cả hát chung), thay ảnh Wikipedia mờ bằng ảnh chính thức.
const people = new Map();
for (const song of UNIQUE_KARAOKE_SONGS) {
  for (const name of splitArtists(song.artist || meta.songs[song.songId]?.artist || song.composer || '')) {
    const key = foldName(name);
    if (!key) continue;
    if (!people.has(key)) people.set(key, { name, titles: [] });
    people.get(key).titles.push(song.title);
  }
}
const tried = new Set(args.includes('--retry-missing') ? [] : meta.photoTried || []);
let photoCount = 0;
for (const [key, { name, titles }] of [...people].sort((a, b) => b[1].titles.length - a[1].titles.length)) {
  if (isArtistPhoto(meta.artists[key]?.image) || tried.has(key)) continue;
  if (outOfTime()) break;
  const found = await patient(() => findArtistPhoto(name, titles, { pause: () => sleep(3100) }));
  if (found === undefined) continue; // Lỗi mạng: lần sau tra lại.
  tried.add(key);
  meta.photoTried = [...tried];
  if (found) meta.artists[key] = { ...(meta.artists[key] || { name, bio: '', url: '' }), image: found };
  photoCount += 1;
  console.log(`ảnh ${photoCount}: ${name} ${found ? 'có' : 'không tìm được'}`);
  if (photoCount % 5 === 0) await save();
}
await save();

const left = [...names.keys()].filter((key) => !(key in meta.artists)).length;
console.log(`xong: ${Object.values(meta.songs).filter(Boolean).length} bài có ảnh, ${Object.values(meta.artists).filter((item) => item?.bio).length} ca sĩ có giới thiệu, ${Object.values(meta.artists).filter((item) => isArtistPhoto(item?.image)).length}/${people.size} ca sĩ có ảnh rõ nét, còn ${left} ca sĩ chưa tra`);
