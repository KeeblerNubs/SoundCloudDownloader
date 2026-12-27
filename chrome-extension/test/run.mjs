// Tests for the M4A pipeline. Integration tests need ffmpeg and ffprobe on PATH and are skipped without them.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildAsc, buildEsds, buildM4a } from '../lib/mp4-writer.js';
import { listBoxes } from '../lib/mp4-reader.js';
import { demuxTs, parseAdts } from '../lib/ts-adts.js';
import { detectSegmentKind, remux } from '../lib/remux.js';
import { parseMediaPlaylist } from '../lib/hls.js';
import {
  artworkUrl,
  fileNameFor,
  pickAacTranscoding,
  tagsFromTrack,
} from '../lib/soundcloud.js';

const results = [];
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`ok    ${name}`);
  } catch (error) {
    results.push({ name, ok: false, error });
    console.log(`FAIL  ${name}\n      ${error.stack ?? error}`);
  }
}

function hasTool(name) {
  try {
    execFileSync(name, ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

// ---------- Unit tests ----------

await test('AudioSpecificConfig for AAC-LC 44.1 kHz stereo is 0x12 0x10', () => {
  assert.deepEqual([...buildAsc(2, 4, 2)], [0x12, 0x10]);
});

await test('esds box wraps the AudioSpecificConfig', () => {
  const asc = buildAsc(2, 4, 2);
  const esds = buildEsds(asc);
  assert.equal(new TextDecoder().decode(esds.subarray(4, 8)), 'esds');
  // DecoderSpecificInfo descriptor (tag 0x05, length 2) followed by the config bytes.
  const found = Buffer.from(esds).includes(Buffer.from([0x05, 0x02, ...asc]));
  assert.ok(found, 'DecoderSpecificInfo with the AudioSpecificConfig not found in esds');
});

await test('parseAdts reads one frame and the stream config from an ADTS header', () => {
  // 20-byte frame, profile LC (1), 44.1 kHz (index 4), 2 channels, no CRC.
  const frame = new Uint8Array(20);
  frame.set([0xff, 0xf1, 0x50, 0x80, 0x02, 0x9f, 0xfc]);
  const { frames, config } = parseAdts(frame);
  assert.equal(frames.length, 1);
  assert.equal(frames[0].length, 13);
  assert.deepEqual(config, { objectType: 2, samplingIndex: 4, sampleRate: 44100, channels: 2 });
});

await test('detectSegmentKind recognises TS, ADTS and fMP4 segments', () => {
  const ts = new Uint8Array(376);
  ts[0] = 0x47;
  ts[188] = 0x47;
  assert.equal(detectSegmentKind(ts), 'ts');
  assert.equal(detectSegmentKind(new Uint8Array([0xff, 0xf1, 0, 0])), 'adts');
  assert.equal(detectSegmentKind(new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70])), 'fmp4');
});

await test('parseMediaPlaylist resolves init and segments and keeps the signed query', () => {
  const text = [
    '#EXTM3U',
    '#EXT-X-VERSION:6',
    '#EXT-X-TARGETDURATION:10',
    '#EXT-X-MAP:URI="init.mp4"',
    '#EXT-X-KEY:METHOD=NONE',
    '#EXTINF:9.97,',
    'seg-0.m4s',
    '#EXTINF:10.00,',
    'seg-1.m4s',
    '#EXT-X-ENDLIST',
  ].join('\n');
  const playlist = parseMediaPlaylist(text, 'https://cf-media.sndcdn.com/abc/playlist.m3u8?Policy=xyz&Signature=sig');
  assert.equal(playlist.initUrl, 'https://cf-media.sndcdn.com/abc/init.mp4?Policy=xyz&Signature=sig');
  assert.equal(playlist.segments.length, 2);
  assert.equal(playlist.segments[1].url, 'https://cf-media.sndcdn.com/abc/seg-1.m4s?Policy=xyz&Signature=sig');
});

await test('parseMediaPlaylist rejects encrypted and master playlists', () => {
  const encrypted = '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="k"\n#EXTINF:1,\na.ts\n';
  assert.throws(() => parseMediaPlaylist(encrypted, 'https://x.example/p.m3u8'), /encrypted/);
  const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nv.m3u8\n';
  assert.throws(() => parseMediaPlaylist(master, 'https://x.example/p.m3u8'), /master/);
});

await test('pickAacTranscoding prefers the highest full-length AAC HLS stream', () => {
  const track = {
    media: {
      transcodings: [
        { preset: 'mp3_0_1', format: { protocol: 'progressive', mime_type: 'audio/mpeg' }, url: 'p' },
        { preset: 'aac_160k', format: { protocol: 'hls', mime_type: 'audio/mp4' }, url: 'a160' },
        { preset: 'aac_256k', format: { protocol: 'hls', mime_type: 'audio/mp4' }, url: 'a256' },
        { preset: 'aac_256k', format: { protocol: 'hls', mime_type: 'audio/mp4' }, url: 'snip', snipped: true },
      ],
    },
  };
  assert.equal(pickAacTranscoding(track).url, 'a256');
  assert.equal(pickAacTranscoding({ media: { transcodings: [] } }), null);
});

await test('tagsFromTrack maps SoundCloud fields to tag names', () => {
  const tags = tagsFromTrack({
    title: 'Song',
    user: { username: 'uploader' },
    publisher_metadata: { artist: 'Real Artist', album_title: 'Album', release_year: 2021 },
    genre: 'House',
    permalink_url: 'https://soundcloud.com/u/song',
    created_at: '2020-05-01T00:00:00Z',
    bpm: 124.5,
  });
  assert.equal(tags.title, 'Song');
  assert.equal(tags.artist, 'Real Artist');
  assert.equal(tags.album, 'Album');
  assert.equal(tags.genre, 'House');
  assert.equal(tags.year, 2021);
  assert.equal(tags.bpm, 124.5);
  assert.equal(tagsFromTrack({ title: 'x', user: { username: 'u' }, created_at: '2020-05-01T00:00:00Z' }).year, 2020);
});

await test('artworkUrl upgrades to 500x500', () => {
  assert.equal(
    artworkUrl({ artwork_url: 'https://i1.sndcdn.com/artworks-abc-large.jpg' }),
    'https://i1.sndcdn.com/artworks-abc-t500x500.jpg'
  );
});

await test('fileNameFor strips path-unsafe characters', () => {
  assert.equal(fileNameFor({ artist: 'A/B', title: 'What? "Now" <x>' }), 'A_B - What_ _Now_ _x_');
  assert.equal(fileNameFor({}), 'track');
});

// ---------- Integration tests (ffmpeg) ----------

const haveFfmpeg = hasTool('ffmpeg') && hasTool('ffprobe');
if (!haveFfmpeg) {
  console.log('skip  ffmpeg integration tests (ffmpeg/ffprobe not found)');
} else {
  const dir = mkdtempSync(join(tmpdir(), 'scvdj-m4a-'));
  const ff = (args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'pipe' });
  const source = ['-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=3', '-ac', '2', '-c:a', 'aac', '-b:a', '128k'];

  ff([...source, '-f', 'adts', join(dir, 'src.aac')]);
  ff([...source, '-f', 'mpegts', join(dir, 'src.ts')]);
  ff([...source, '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-frag_duration', '500000', '-f', 'mp4', join(dir, 'frag.mp4')]);
  ff(['-f', 'lavfi', '-i', 'color=c=red:s=300x300', '-frames:v', '1', join(dir, 'cover.jpg')]);

  const decodePcm = (file) =>
    execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:a:0', '-f', 's16le', '-ac', '2', '-ar', '44100', '-'], {
      maxBuffer: 1 << 30,
    });
  const probe = (file) =>
    JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-of', 'json', '-show_format', '-show_streams', file], { encoding: 'utf8' }));

  const reference = decodePcm(join(dir, 'src.aac'));
  assert.ok(reference.length > 0, 'reference decode produced no audio');

  await test('ADTS source remuxes to an M4A that decodes to identical audio', () => {
    const audio = remux({ init: null, segments: [new Uint8Array(readFileSync(join(dir, 'src.aac')))] });
    const out = join(dir, 'from-adts.m4a');
    writeFileSync(out, buildM4a({ ...audio, tags: { title: 'T' } }));
    assert.ok(decodePcm(out).equals(reference), 'decoded PCM differs from the source');
  });

  await test('MPEG-TS segment remuxes to an M4A that decodes to identical audio', () => {
    const segment = new Uint8Array(readFileSync(join(dir, 'src.ts')));
    const audio = remux({ init: null, segments: [segment] });
    assert.equal(audio.channels, 2);
    assert.equal(audio.sampleRate, 44100);
    const out = join(dir, 'from-ts.m4a');
    writeFileSync(out, buildM4a({ ...audio, tags: { title: 'T' } }));
    assert.ok(decodePcm(out).equals(reference), 'decoded PCM differs from the source');
  });

  await test('fragmented MP4 (init + several fragments) remuxes to identical audio', () => {
    const file = new Uint8Array(readFileSync(join(dir, 'frag.mp4')));
    const top = listBoxes(file);
    const firstMoof = top.find((b) => b.type === 'moof');
    assert.ok(firstMoof, 'fixture has no moof');
    const init = file.subarray(0, firstMoof.start);
    const segments = [];
    const moofs = top.filter((b) => b.type === 'moof');
    for (let i = 0; i < moofs.length; i++) {
      const end = i + 1 < moofs.length ? moofs[i + 1].start : file.length;
      segments.push(file.subarray(moofs[i].start, end));
    }
    assert.ok(segments.length > 1, 'expected several fragments to exercise concatenation');
    const audio = remux({ init, segments });
    const out = join(dir, 'from-frag.m4a');
    writeFileSync(out, buildM4a({ ...audio, tags: { title: 'T' } }));
    assert.ok(decodePcm(out).equals(reference), 'decoded PCM differs from the source');
  });

  await test('tags and cover art are written and readable by ffprobe', () => {
    const audio = remux({ init: null, segments: [new Uint8Array(readFileSync(join(dir, 'src.aac')))] });
    const out = join(dir, 'tagged.m4a');
    writeFileSync(
      out,
      buildM4a({
        ...audio,
        tags: {
          title: 'Test Title',
          artist: 'Test Artist',
          album: 'Test Album',
          albumArtist: 'Test Artist',
          genre: 'Test Genre',
          year: 2024,
          comment: 'https://soundcloud.com/test/track',
          bpm: 128,
        },
        artwork: new Uint8Array(readFileSync(join(dir, 'cover.jpg'))),
      })
    );
    const info = probe(out);
    const audioStream = info.streams.find((s) => s.codec_type === 'audio');
    assert.equal(audioStream.codec_name, 'aac');
    assert.equal(audioStream.sample_rate, '44100');
    assert.equal(audioStream.channels, 2);
    assert.ok(Math.abs(Number(info.format.duration) - 3) < 0.1, `duration ${info.format.duration}`);

    const tags = info.format.tags ?? {};
    const lower = Object.fromEntries(Object.entries(tags).map(([k, v]) => [k.toLowerCase(), v]));
    console.log(`      format tags: ${JSON.stringify(tags)}`);
    assert.equal(lower.title, 'Test Title');
    assert.equal(lower.artist, 'Test Artist');
    assert.equal(lower.album, 'Test Album');
    assert.equal(lower.genre, 'Test Genre');
    assert.equal(lower.date, '2024');
    assert.equal(lower.comment, 'https://soundcloud.com/test/track');

    const cover = info.streams.find((s) => s.disposition?.attached_pic === 1);
    assert.ok(cover, 'cover art stream not found');
  });

  await test('the M4A is a valid flat MP4 (moov before mdat)', () => {
    const file = new Uint8Array(readFileSync(join(dir, 'tagged.m4a')));
    const types = listBoxes(file).map((b) => b.type);
    assert.deepEqual(types, ['ftyp', 'moov', 'mdat']);
  });

  const tsSegmentDemux = demuxTs(new Uint8Array(readFileSync(join(dir, 'src.ts'))));
  await test('MPEG-TS demux yields the same number of AAC frames as the ADTS source', () => {
    const adts = parseAdts(new Uint8Array(readFileSync(join(dir, 'src.aac'))));
    assert.equal(tsSegmentDemux.frames.length, adts.frames.length);
  });
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exitCode = failed.length ? 1 : 0;
