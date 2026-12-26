/**
 * The picture a phone reads, for one short text such as the address of a code app. Only what that needs of the standard (ISO 18004): bytes, the lowest level of
 * repair, sizes 1 to 10, one mask. Rows of dark and light. Null when the text is too long for it.
 */
const REPAIR = [7, 10, 15, 20, 26, 18, 20, 24, 30, 18], BLOCKS = [1, 1, 1, 1, 1, 2, 2, 2, 2, 4]
const MIDDLES = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]]

/** Counting in the field of 256 that the repair bytes are made with. */
const times = (a: number, b: number) => { let z = 0; for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((b >>> i) & 1) * a } return z }
function repairOf(data: number[], count: number): number[] {
  const divisor = [...Array<number>(count - 1).fill(0), 1]
  for (let i = 0, root = 1; i < count; i++, root = times(root, 2)) for (let j = 0; j < count; j++) divisor[j] = times(divisor[j], root) ^ (divisor[j + 1] ?? 0)
  const rest = Array<number>(count).fill(0)
  for (const b of data) { const factor = b ^ rest.shift()!; rest.push(0); divisor.forEach((d, i) => { rest[i] ^= times(d, factor) }) }
  return rest
}

export function qrCode(text: string): boolean[][] | null {
  const bytes = [...new TextEncoder().encode(text)]
  const bytesIn = (v: number) => { const n = v / 7 | 0, all = (16 * v + 128) * v + 64 - (v > 1 ? (25 * (n + 2) - 10) * (n + 2) - 55 : 0) - (v > 6 ? 36 : 0); return all >> 3 }
  const room = (v: number) => bytesIn(v) - REPAIR[v - 1] * BLOCKS[v - 1], v = REPAIR.map((_, i) => i + 1).find(v => bytes.length + (v > 9 ? 3 : 2) <= room(v))
  if (!v) return null

  // How long it is, the text, and the filling at the end.
  const bits = [0, 1, 0, 0], put = (value: number, length: number) => { for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1) }
  put(bytes.length, v > 9 ? 16 : 8)
  for (const b of bytes) put(b, 8)
  put(0, Math.min(4, room(v) * 8 - bits.length))
  while (bits.length % 8) bits.push(0)
  for (let fill = 0xec; bits.length < room(v) * 8; fill ^= 0xec ^ 0x11) put(fill, 8)
  const data = Array.from({ length: bits.length / 8 }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8).join(''), 2))

  // In blocks, each with its repair bytes, and then one byte of each in turn.
  const n = BLOCKS[v - 1], repair = REPAIR[v - 1], short = n - bytesIn(v) % n, size = Math.floor(bytesIn(v) / n) - repair, blocks: number[][] = []
  for (let i = 0, at = 0; i < n; i++) { const length = size + (i < short ? 0 : 1); blocks.push(data.slice(at, at += length)) }
  const extra = blocks.map(b => repairOf(b, repair)), all: number[] = []
  for (let i = 0; i <= size; i++) for (const b of blocks) if (i < b.length) all.push(b[i])
  for (let i = 0; i < repair; i++) for (const e of extra) all.push(e[i])

  // The picture. What is set here is not free for the text.
  const width = v * 4 + 17, dark = Array.from({ length: width }, () => Array<boolean>(width).fill(false)), taken = Array.from({ length: width }, () => Array<boolean>(width).fill(false))
  const set = (x: number, y: number, on: boolean) => { if (x >= 0 && y >= 0 && x < width && y < width) { dark[y][x] = on; taken[y][x] = true } }
  for (let i = 0; i < width; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0) }
  for (const [cx, cy] of [[3, 3], [width - 4, 3], [3, width - 4]]) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const far = Math.max(Math.abs(dx), Math.abs(dy)); set(cx + dx, cy + dy, far !== 2 && far !== 4) }
  const m = [...MIDDLES[v - 1]], last = m.length - 1
  m.forEach((cx, i) => m.forEach((cy, j) => { if (!((i === 0 && (j === 0 || j === last)) || (i === last && j === 0))) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1) }))
  // Lowest level of repair, first mask. The same twice, in case one corner cannot be read.
  let rest = 0b01000
  for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >>> 9) * 0x537)
  const kind = ((0b01000 << 10) | rest) ^ 0x5412, bit = (value: number, i: number) => ((value >>> i) & 1) === 1
  for (let i = 0; i < 15; i++) {
    set(8, i < 6 ? i : i < 8 ? i + 1 : width - 15 + i, bit(kind, i))
    set(i < 8 ? width - 1 - i : i < 9 ? 15 - i : 14 - i, 8, bit(kind, i))
  }
  set(8, width - 8, true)
  if (v > 6) {
    let left = v
    for (let i = 0; i < 12; i++) left = (left << 1) ^ ((left >>> 11) * 0x1f25)
    for (let i = 0; i < 18; i++) { const a = width - 11 + i % 3, b = Math.floor(i / 3), on = bit((v << 12) | left, i); set(a, b, on); set(b, a, on) }
  }
  // Up and down in columns of two, from the right.
  let i = 0
  for (let right = width - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let step = 0; step < width; step++) for (let j = 0; j < 2; j++) {
      const x = right - j, y = ((right + 1) & 2) === 0 ? width - 1 - step : step
      if (taken[y][x]) continue
      dark[y][x] = i < all.length * 8 && bit(all[i >> 3], 7 - (i & 7))
      i++
      if ((x + y) % 2 === 0) dark[y][x] = !dark[y][x]
    }
  }
  return dark
}
