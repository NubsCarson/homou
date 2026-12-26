/** What a phone line plays: 8,000 samples a second. More does not get through. */
const RATE = 8_000, MOST = 120
/** Turns whatever this browser can play into a file every phone line can: one channel, 16 bits, nothing pressed together. */
export async function phoneSound(source: Blob): Promise<File> {
  const sound = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await source.arrayBuffer()).catch(() => { throw new Error('This file could not be read. Try an MP3, M4A or WAV.') })
  if (sound.duration > MOST) throw new Error('That is too long. Keep it under two minutes.')
  if (sound.duration < 1) throw new Error('That is too short. Say at least a few words.')
  const out = new OfflineAudioContext(1, Math.floor(sound.duration * RATE), RATE), node = new AudioBufferSourceNode(out, { buffer: sound })
  node.connect(out.destination)
  node.start()
  const samples = (await out.startRendering()).getChannelData(0), bytes = samples.length * 2, v = new DataView(new ArrayBuffer(44 + bytes)), word = (at: number, text: string) => { for (const [i, c] of [...text].entries()) v.setUint8(at + i, c.charCodeAt(0)) }
  word(0, 'RIFF'); v.setUint32(4, 36 + bytes, true); word(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
  v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); word(36, 'data'); v.setUint32(40, bytes, true)
  for (const [i, s] of samples.entries()) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true)
  return new File([v.buffer], 'Voicemail greeting.wav', { type: 'audio/wav' })
}
