/**
 * The sound of the opening, made here: three low voices that swell and breathe with the light, a soft tone for every answer, and a chord that opens
 * where the light lands. All of it stands in a large room, which is made here too. A browser only lets it start with a key or a click, so it fades
 * in whenever that comes.
 */
const LOW = [110, 165, 220], OPEN = [220, 277.2, 330, 440, 554.4], ANSWERS = [330, 415, 440, 554.4, 494, 659.3]
/** The breath of the light (opening.css), in seconds. */
const BREATH = 2.4
export function makeSound() {
  let ctx: AudioContext | null = null, out: GainNode | null = null, room: GainNode | null = null, bed: GainNode | null = null, on = true, over = false, count = 0
  const gain = (value: number, into: AudioNode) => { const g = ctx!.createGain(); g.gain.value = value; g.connect(into); return g }
  const level = (g: GainNode, to: number, seconds: number) => { const at = ctx!.currentTime; g.gain.cancelScheduledValues(at); g.gain.setValueAtTime(g.gain.value, at); g.gain.linearRampToValueAtTime(to, at + seconds) }
  const voice = (type: OscillatorType, hz: number, into: AudioNode, detune = 0, at = 0) => { const o = ctx!.createOscillator(); o.type = type; o.frequency.value = hz; o.detune.value = detune; o.connect(into); o.start(at); return o }
  /** Swells for a moment and dies away in the room. */
  const tone = (hz: number, loud: number, seconds: number, wait = 0, swell = 0.09) => {
    if (!ctx || !out || !room) return
    const at = ctx.currentTime + wait, g = gain(0, out)
    g.connect(room)
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(loud, at + swell); g.gain.setTargetAtTime(0, at + swell, seconds / 5)
    voice('sine', hz, g, 0, at).stop(at + swell + seconds * 1.6)
    voice('sine', hz * 2, gain(0.14, g), 4, at).stop(at + swell + seconds * 1.6)
  }
  /** A room of three and a half seconds: noise that falls away, and gets duller while it does. */
  const walls = () => {
    const rate = ctx!.sampleRate, length = Math.round(rate * 3.5), buffer = ctx!.createBuffer(2, length, rate)
    for (const side of [0, 1]) { const data = buffer.getChannelData(side); let last = 0; for (let i = 0; i < length; i++) { const t = i / length; last += (Math.random() * 2 - 1 - last) * (0.45 - 0.38 * t); data[i] = last * Math.min(1, i / (rate * 0.02)) * (1 - t) ** 3 } }
    return buffer
  }
  return {
    start() {
      if (ctx) return
      ctx = new AudioContext()
      const dull = ctx.createBiquadFilter(), hall = ctx.createConvolver()
      dull.type = 'lowpass'; dull.frequency.value = 900; dull.Q.value = 0.2
      dull.connect(ctx.destination)
      out = gain(on ? 1 : 0, dull)
      hall.buffer = walls()
      hall.connect(gain(0.8, out))
      room = gain(1, hall)
      bed = gain(0, out)
      const breathing = gain(0.85, bed), sway = ctx.createGain()
      sway.gain.value = 0.15
      sway.connect(breathing.gain)
      // The light goes by the clock, so this joins it on its way up.
      voice('sine', 1 / BREATH, sway, 0, ctx.currentTime + (1.25 * BREATH - Date.now() / 1000 % BREATH) % BREATH)
      // Two that are not quite the same, for each of them, or it stands still.
      LOW.forEach((hz, i) => { for (const off of [-3.5, 3.5]) voice('triangle', hz, gain([0.5, 0.32, 0.2][i], breathing), off + i) })
      level(bed, 0.04, 4)
    },
    answer() { tone(ANSWERS[count++ % ANSWERS.length], 0.04, 1.4) },
    /** The lights go on. After that it dies away by itself. */
    open() {
      if (!ctx || !bed) return
      over = true
      OPEN.forEach((hz, i) => tone(hz, 0.022, 3.4, i * 0.11, 0.35))
      level(bed, 0, 3.5)
      setTimeout(() => void ctx?.close(), 9_000)
    },
    set(next: boolean) { on = next; if (out) level(out, on ? 1 : 0, 0.3) },
    /** Left in the middle. When it was seen to the end, the last chord may ring out. */
    end() { if (ctx && !over && ctx.state !== 'closed') void ctx.close() },
  }
}
