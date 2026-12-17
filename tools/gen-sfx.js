const fs = require('fs');
const path = require('path');

const RATE = 22050;

// 音色唯一真源：按主题分支的参数表，pop/clip 只消费这里，不得在别处硬编码音色数值
const VOICES = {
  starry: {
    pop: { dur: 0.11, f0: 880, fHalf: 0.05, decay: 0.035, gain: 0.7 },
    clip: { dur: 0.09, c1End: 0.018, c1Decay: 0.006, c2Start: 0.04, c2End: 0.06, c2Decay: 0.006, c2Gain: 0.8, gain: 0.6 }
  }
};

function wavBuffer(samples) {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((s, i) => {
    const v = Math.max(-1, Math.min(1, s));
    data.writeInt16LE(Math.round(v * 32767), i * 2);
  });
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

function pop(v) {
  const n = Math.round(RATE * v.dur);
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const freq = v.f0 * Math.pow(0.5, t / v.fHalf);
    const env = Math.exp(-t / v.decay);
    out.push(Math.sin(2 * Math.PI * freq * t) * env * v.gain);
  }
  return out;
}

function clip(v) {
  const n = Math.round(RATE * v.dur);
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const click1 = t < v.c1End ? Math.exp(-t / v.c1Decay) : 0;
    const click2 = t > v.c2Start && t < v.c2End ? Math.exp(-(t - v.c2Start) / v.c2Decay) : 0;
    const noise = Math.sin(i * 12.9898) * 43758.5453;
    const frac = noise - Math.floor(noise);
    out.push((click1 + click2 * v.c2Gain) * (frac * 2 - 1) * v.gain);
  }
  return out;
}

const themeArg = process.argv.slice(2).find((a) => a.startsWith('--theme='));
const theme = themeArg ? themeArg.slice('--theme='.length) : 'starry';
const voice = VOICES[theme];
if (!voice) {
  console.error('unknown-sfx-voice: ' + theme);
  process.exit(1);
}
const dir = path.join(__dirname, '..', 'theme', theme, 'sfx');
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, 'pop.wav'), wavBuffer(pop(voice.pop)));
fs.writeFileSync(path.join(dir, 'clip.wav'), wavBuffer(clip(voice.clip)));
console.log('sfx written:', dir);