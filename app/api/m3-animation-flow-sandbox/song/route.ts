import { SONG } from "@/lib/m3-animation-flow-sandbox/studio";

export const dynamic = "force-static";

// Pocket Voltage: original sandbox-only score, rendered deterministically into
// PCM. No samples, third-party song, external fetch, or tempo estimation.
export function GET() {
  const rate = 22050, samples = SONG.durationMs * rate / 1000;
  const b = new ArrayBuffer(44 + samples * 2), data = new DataView(b);
  const text = (at: number, s: string) => Array.from(s).forEach((c, i) => data.setUint8(at+i, c.charCodeAt(0)));
  text(0, "RIFF"); data.setUint32(4, b.byteLength - 8, true);
  text(8, "WAVEfmt "); data.setUint32(16, 16, true); data.setUint16(20, 1, true);
  data.setUint16(22, 1, true); data.setUint32(24, rate, true); data.setUint32(28, 2 * rate, true);
  data.setUint16(32, 2, true); data.setUint16(34, 16, true); text(36, "data"); data.setUint32(40, samples * 2, true);
  const tau = 2 * Math.PI, hz = (n: number) => 440 * 2 ** ((n-69)/12);
  const chords = [[45,60,64,67,71],[41,60,64,65,69],[48,59,62,64,67],[43,59,62,65,67]].map(c => c.map(hz));
  const melody = [76, 79, 81, 84, 83, 79, 76, 74].map(hz);
  let seed = 98721, filtered = 0;
  const beatSeconds = 60 / SONG.bpm;
  for (let n = 0; n < samples; n++) {
    const seconds = n / rate, beats = seconds / beatSeconds;
    const beat = Math.floor(beats), bar = Math.floor(beat/4), step = beat % 4;
    const eighth = Math.floor(beats * 2) % 8, sixteenth = Math.floor(beats * 4) % 16;
    const at = (beats % 1)*beatSeconds;
    const sub = (beats * 2 % 1)*beatSeconds/2;
    const tiny = (beats * 4 % 1)*beatSeconds/4;
    const fill = bar % 8 === 7;
    const [bass, ...harmony] = chords[Math.floor(bar/2) % 4];
    seed = (Math.imul(seed, 1664525)+1013904223) >>> 0;
    const noise = seed / 2147483648 - 1;
    filtered += (noise - filtered) * .22;
    const hat = (noise-filtered) * Math.exp(-sub * 54) * (eighth % 2 ? .075 : .048);
    const clap = (step % 2 === 1 ? Math.exp(-at * 23) * (.23*filtered + .13*noise) : 0);
    const kick = Math.sin(tau * (52*at + 3.5*(1-Math.exp(-at*31)))) * Math.exp(-at*18) * (step === 0 || step === 2 ? .35 : .24);
    const bassNote = bass * (eighth === 7 ? 2 : 1);
    const bassOsc = Math.sin(tau * bassNote * sub) + .28 * Math.sin(2*tau*bassNote*sub);
    const bassLine = bassOsc * .21 * Math.exp(-sub*9) * Math.min(sub*100,1) * (eighth === 3 ? .22 : 1);
    const chord = harmony.reduce((sum, f) => sum + Math.sin(tau * f * sub), 0) * .026 *
      Math.min(1, sub*115) * Math.exp(-sub*15) * (eighth % 2 === 1 ? 1 : .18);
    const accent = melody[(sixteenth + bar*3)%melody.length];
    const lead = (bar >= 8 && bar < 41 && (sixteenth % 3 === 0 || fill))
      ? .095 * Math.sin(tau * accent * tiny + .5*Math.sin(tau*accent*2*tiny)) *
      Math.min(1, tiny*140) * Math.exp(-tiny*25) : 0;
    const section = bar === 0 ? .45 : bar === 39 ? .88 : bar >= 40 ? .68 : 1;
    const envelope = Math.min(1, seconds*220, (samples-n)/(rate*1.45));
    const v = (hat+clap+kick+bassLine+chord+lead)*envelope*section;
    data.setInt16(44+n*2, Math.round(Math.tanh(v*1.36) * 30000), true);
  }
  return new Response(b, { headers: {
    "Content-Type": "audio/wav", "Cache-Control": "public, max-age=86400, s-maxage=604800",
  } });
}
