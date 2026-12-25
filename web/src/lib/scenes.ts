/**
 * What lies behind the glass where the desktop cannot: a few landscapes of light, drawn here instead of loaded, each by day and by
 * night, or a picture of your own. It comes out blurred and kept within a narrow range of brightness, the way macOS does it with the
 * desktop, so words on the glass are as easy to read over any of them.
 */
type Stop = [at: number, color: string]
type Light = { sky: Stop[]; sun: [x: number, y: number, size: number, color: string]; land: [far: string, near: string]; mist: string }
type Scene = { label: string; horizon: number; layers: number; rough: number; water?: boolean; day: Light; night: Light }
export const SCENES = {
  ridge: {
    label: 'Ridge', horizon: 0.36, layers: 6, rough: 1,
    day: { sky: [[0, '#7fa9d6'], [0.55, '#c9d9e8'], [1, '#ffe3c4']], sun: [0.2, 0.34, 0.5, '#fff1d6'], land: ['#a9bfd4', '#2f5a5c'], mist: '#ffeedd' },
    night: { sky: [[0, '#3a5aa6'], [0.5, '#6f7fc0'], [1, '#f79fc4']], sun: [0.12, 0.38, 0.5, '#ffc0d4'], land: ['#a7a2e0', '#2b4a70'], mist: '#d79fb0' },
  },
  coast: {
    label: 'Coast', horizon: 0.44, layers: 2, rough: 0.35, water: true,
    day: { sky: [[0, '#5fa8dc'], [0.6, '#b8dcef'], [1, '#fff0d8']], sun: [0.16, 0.36, 0.42, '#fffbe8'], land: ['#7db4c4', '#1f7f93'], mist: '#ffffff' },
    night: { sky: [[0, '#14305e'], [0.6, '#2c70ae'], [1, '#8fd3e0']], sun: [0.12, 0.26, 0.34, '#dcefff'], land: ['#4fa6c6', '#155070'], mist: '#9adbe6' },
  },
  dunes: {
    label: 'Dunes', horizon: 0.4, layers: 5, rough: 0.18,
    day: { sky: [[0, '#9cc4de'], [0.6, '#f6dcc4'], [1, '#ffd0a4']], sun: [0.18, 0.3, 0.5, '#fff4dc'], land: ['#f3c496', '#c26a3c'], mist: '#ffe9cf' },
    night: { sky: [[0, '#3a2b80'], [0.55, '#a6529f'], [1, '#ffa77c']], sun: [0.1, 0.36, 0.46, '#ffd3a8'], land: ['#d97a9c', '#6b2f78'], mist: '#ffab92' },
  },
  aurora: {
    label: 'Aurora', horizon: 0.66, layers: 3, rough: 0.8,
    day: { sky: [[0, '#a9c8f5'], [0.4, '#c6e8dc'], [0.75, '#e6dcf7'], [1, '#fbe6ee']], sun: [0.1, 0.3, 0.6, '#d3fbe6'], land: ['#b9cfe0', '#5d8a8c'], mist: '#f5fbff' },
    night: { sky: [[0, '#142052'], [0.3, '#1c7f86'], [0.55, '#46d3a2'], [0.82, '#4a86bd'], [1, '#2c3a70']], sun: [0.14, 0.24, 0.42, '#9dffd6'], land: ['#3a7698', '#163452'], mist: '#6fe6bd' },
  },
} satisfies Record<string, Scene>
export type SceneKey = keyof typeof SCENES

/** The same numbers every time, so a landscape never changes. */
const dice = (seed: number) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
const alpha = (hex: string, a: number) => hex + Math.round(a * 255).toString(16).padStart(2, '0')
const mix = (a: string, b: string, t: number) => '#' + [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('')

function draw(c: CanvasRenderingContext2D, key: SceneKey, dark: boolean, w: number, h: number) {
  const s: Scene = SCENES[key], light = dark ? s.night : s.day, roll = dice(key.length * 7919 + key.charCodeAt(0)), horizon = s.horizon * h
  const fill = (from: number, to: number, stops: Stop[]) => { const g = c.createLinearGradient(0, from, 0, to); for (const [at, color] of stops) g.addColorStop(at, color); return g }
  // Falls off the way light does, so no ring shows where it ends.
  const glow = (x: number, y: number, r: number, color: string, strength: number) => { const g = c.createRadialGradient(x, y, 0, x, y, r); for (let i = 0; i <= 12; i++) g.addColorStop(i / 12, alpha(color, strength * (Math.exp(-4.6 * (i / 12) ** 1.35) - 0.01))); c.fillStyle = g; c.fillRect(0, 0, w, h) }
  c.fillStyle = fill(0, horizon * 1.15, light.sky); c.fillRect(0, 0, w, h)
  const [sx, sy, size, shine] = light.sun
  glow(sx * w, sy * h, size * w, shine, dark ? 0.75 : 0.9)
  if (s.water) {
    c.fillStyle = fill(horizon, h, [[0, light.land[0]], [1, light.land[1]]]); c.fillRect(0, horizon, w, h - horizon)
    // The path of light on the sea, wider the closer it comes.
    for (let i = 0; i < 60; i++) { const t = roll(), y = horizon + t * t * (h - horizon), half = w * (0.02 + t * 0.13) * (0.4 + roll()); c.fillStyle = alpha(shine, 0.32 * (1 - t * 0.75)); c.fillRect(sx * w - half + (roll() - 0.5) * w * 0.05, y, half * 2, 1 + t * 5) }
  }
  for (let i = 0; i < s.layers; i++) {
    const t = s.layers > 1 ? i / (s.layers - 1) : 1, base = (s.water ? 0.72 : s.horizon) * h + t * (h * (s.water ? 0.2 : 0.9 - s.horizon)), tall = h * (0.05 + 0.09 * t) * (0.6 + s.rough * 0.7)
    // Random heights with smooth ways between them, on top of finer ones. Folded over, the valleys of mountains become peaks.
    const heights = Array.from({ length: 6 }, (_, n) => Array.from({ length: 3 * 2 ** n + 2 }, roll))
    const line = (x: number) => heights.reduce((sum, row, n) => { const p = x * (row.length - 2), i = Math.floor(p), t = p - i, v = row[i] + (row[i + 1] - row[i]) * t * t * (3 - 2 * t), peak = 1 - Math.abs(v * 2 - 1); return sum + (s.rough > 0.5 ? peak * 1.5 - 0.6 : v * 2 - 1) * (n ? s.rough : 1) / 2.1 ** n }, 0)
    c.beginPath(); c.moveTo(0, h)
    for (let x = 0; x <= w; x++) c.lineTo(x, base - tall * line(x / w))
    c.lineTo(w, h); c.closePath()
    const color = mix(light.land[0], light.land[1], s.water ? 1 : t)
    c.fillStyle = fill(base - tall * 1.6, base + h * 0.2, [[0, color], [1, mix(color, light.mist, s.water ? 0.05 : 0.38 * (1 - t))]]); c.fill()
  }
  glow(sx * w, sy * h, size * w * 1.3, shine, dark ? 0.16 : 0.22)
}

/** Three quick passes of an average come close to the soft blur a lens gives. Not every browser can blur on a canvas by itself. */
function blur(px: Float32Array, w: number, h: number, radius: number) {
  const r = Math.max(1, Math.round(radius)), out = new Float32Array(px.length), wide = r * 2 + 1
  const pass = (from: Float32Array, to: Float32Array, lines: number, length: number, line: number, step: number) => {
    for (let l = 0; l < lines; l++) for (let k = 0; k < 3; k++) {
      const at = (i: number) => l * line + Math.min(length - 1, Math.max(0, i)) * step + k
      let sum = 0
      for (let i = -r; i <= r; i++) sum += from[at(i)]
      for (let i = 0; i < length; i++) { to[at(i)] = sum / wide; sum += from[at(i + r + 1)] - from[at(i - r)] }
    }
  }
  for (let i = 0; i < 3; i++) { pass(px, out, h, w, w * 3, 3); pass(out, px, w, h, 3, w * 3) }
}

export type Behind = { scene: string; own?: CanvasImageSource & { width: number; height: number } | null; dark: boolean; clear: number }
/** `glass` leaves it as it lies behind the window. Without it, it is only the picture, for choosing one. */
export function paint({ scene, own, dark, clear }: Behind, w = 720, h = 450, glass = true): string {
  const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h }), c = canvas.getContext('2d', { willReadFrequently: true })!
  if (own) { const r = Math.max(w / own.width, h / own.height); c.drawImage(own, (w - own.width * r) / 2, (h - own.height * r) / 2, own.width * r, own.height * r) }
  else draw(c, scene in SCENES ? scene as SceneKey : 'ridge', dark, w, h)
  if (!glass) return canvas.toDataURL('image/webp', 0.8)
  const image = c.getImageData(0, 0, w, h), { data } = image, px = new Float32Array(w * h * 3), roll = dice(99)
  for (let i = 0, j = 0; i < data.length; i += 4) { px[j++] = data[i]; px[j++] = data[i + 1]; px[j++] = data[i + 2] }
  blur(px, w, h, (w / 1440) * (5 + 21 * (1 - clear)))
  // Measured on macOS 26: what its clearest material makes of white, of black and of everything in between.
  const [low, range] = dark ? [24, 0.463] : [114, 0.47]
  for (let i = 0, j = 0; i < data.length; i += 4, j += 3) {
    const grey = px[j] * 0.213 + px[j + 1] * 0.715 + px[j + 2] * 0.072
    // A trace of grain. Soft gradients would show steps without it.
    const grain = roll() * 1.6 - 0.8
    for (let k = 0; k < 3; k++) data[i + k] = low + range * Math.min(255, Math.max(0, grey + (px[j + k] - grey) * 1.6)) + grain
  }
  c.putImageData(image, 0, 0)
  return canvas.toDataURL('image/webp', 0.9)
}
