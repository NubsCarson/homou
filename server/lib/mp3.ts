const BITRATES = [[0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160]], RATES = [44_100, 48_000, 32_000]
/** How long the frame of layer 3 at this place is, or 0 when there is none. */
function frameAt(b: Buffer, at: number): number {
  if (b.length < at + 4 || b[at] !== 0xff || (b[at + 1] & 0xe6) !== 0xe2) return 0
  const version = (b[at + 1] >> 3) & 3, one = version === 3, kbit = BITRATES[one ? 0 : 1][b[at + 2] >> 4], rate = RATES[(b[at + 2] >> 2) & 3] / (one ? 1 : version === 2 ? 2 : 4)
  return kbit && rate ? Math.floor(((one ? 144_000 : 72_000) * kbit) / rate) + ((b[at + 2] >> 1) & 1) : 0
}
/**
 * Several recordings of one call as one. The frames of an mp3 stand for themselves, so the files are put behind each other. Only what
 * stands in front goes: the tag, and the frame that says how long that part alone was, or a player would stop there.
 */
export function joinMp3(parts: Buffer[]): Buffer {
  if (parts.length === 1) return parts[0]
  return Buffer.concat(parts.map(b => {
    const at = b.toString('latin1', 0, 3) === 'ID3' ? 10 + ((b[6] & 127) << 21 | (b[7] & 127) << 14 | (b[8] & 127) << 7 | (b[9] & 127)) : 0, first = frameAt(b, at)
    return b.subarray(first && /Xing|Info|VBRI/.test(b.toString('latin1', at, at + Math.min(first, 200))) ? at + first : at)
  }))
}
