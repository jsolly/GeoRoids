/**
 * ITU-R BS.1770-4 loudness at 48 kHz: K-weighting, 400 ms momentary blocks
 * and gated integration. One-shots are normalized by their loudest momentary
 * block (how game audio levels a cue), loops by integrated loudness.
 */
import { Biquad, SAMPLE_RATE, type Stereo } from './dsp';

const PRE_B = [1.53512485958697, -2.69169618940638, 1.19839281085285] as const;
const PRE_A = [-1.69065929318241, 0.73248077421585] as const;
const RLB_B = [1, -2, 1] as const;
const RLB_A = [-1.99004745483398, 0.99007225036621] as const;

function weightedSquares(channel: Float32Array): Float64Array {
  const pre = new Biquad();
  const rlb = new Biquad();
  pre.setRaw(PRE_B, PRE_A);
  rlb.setRaw(RLB_B, RLB_A);
  const out = new Float64Array(channel.length);
  for (let index = 0; index < channel.length; index++) {
    const y = rlb.process(pre.process(channel[index] ?? 0));
    out[index] = y * y;
  }
  return out;
}

/** Mean-square power of each 400 ms block with 75 % overlap (summed channels). */
function blockPowers(bus: Stereo): number[] {
  const left = weightedSquares(bus.left);
  const right = weightedSquares(bus.right);
  const block = Math.round(0.4 * SAMPLE_RATE);
  const step = Math.round(0.1 * SAMPLE_RATE);
  const powers: number[] = [];
  // Short sounds still get one block, padded with silence.
  const last = Math.max(0, left.length - block);
  for (let start = 0; start <= last; start += step) {
    let sum = 0;
    for (let index = start; index < start + block; index++) {
      sum += (left[index] ?? 0) + (right[index] ?? 0);
    }
    powers.push(sum / block);
  }
  return powers;
}

const toLufs = (power: number): number => -0.691 + 10 * Math.log10(Math.max(1e-12, power));

export function momentaryMaxLufs(bus: Stereo): number {
  return toLufs(Math.max(...blockPowers(bus)));
}

export function integratedLufs(bus: Stereo): number {
  const powers = blockPowers(bus).filter((power) => toLufs(power) > -70);
  if (powers.length === 0) {
    return -70;
  }
  const mean = powers.reduce((a, b) => a + b, 0) / powers.length;
  const relative = toLufs(mean) - 10;
  const gated = powers.filter((power) => toLufs(power) > relative);
  return toLufs(gated.reduce((a, b) => a + b, 0) / Math.max(1, gated.length));
}
