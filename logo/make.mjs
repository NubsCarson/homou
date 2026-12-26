// Makes every picture of the logo out of logo.svg next to this: "npm run logo". It draws with the browser inside Electron, so nothing has to be installed for it.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..'), SOURCE = path.join(import.meta.dirname, 'logo.svg')
/** On light and on dark. In the CRM itself it has the colours of the screen. */
const BLUE = ['#2563eb', '#3b82f6'], REST = ['#0e0e10', '#fafafa'], TILE = '#18181b'

/** Everything that is made. `texts`: file and what is in it. `pictures`: file, how many pixels wide, and the drawing. */
export function all(source) {
  const drawing = id => { const inside = new RegExp(`<symbol id="${id}"[^>]*>([^]*?)</symbol>`).exec(source)[1]; return { dot: /<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"/.exec(inside)?.slice(1).map(Number), paths: [...inside.matchAll(/\sd="([^"]+)"/g)].map(m => m[1]), inside: inside.trim() } }
  const mark = drawing('mark'), small = drawing('small'), word = drawing('word'), tile = drawing('tile')
  const svg = (box, inside) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}">${inside}</svg>`
  const shapes = ({ dot: [x, y, r], paths }, blue = '', rest = '') => `<circle cx="${x}" cy="${y}" r="${r}"${blue && ` fill="${blue}"`}/><path${rest && ` fill="${rest}"`} d="${paths[0]}"/>`
  /** Light or dark by itself, as the computer is. */
  const both = of => svg('0 0 32 32', `<style>circle{fill:${BLUE[0]}}path{fill:${REST[0]}}@media(prefers-color-scheme:dark){circle{fill:${BLUE[1]}}path{fill:${REST[1]}}}</style>${shapes(of)}`)
  const onTile = `<g fill="${TILE}">${tile.inside}</g><g transform="translate(249.6 249.6) scale(16.4)">${shapes(mark, BLUE[1], REST[1])}</g>`
  const bar = svg('0 0 18 18', `<g transform="translate(1 1) scale(.5)">${shapes(small, '#000', '#000')}</g>`)
  const [, start] = /<path transform="translate\(([\d.]+) 0\)"/.exec(word.inside), [, width, height] = /<symbol id="word" viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(source)
  return {
    texts: {
      'web/public/favicon.svg': `${both(small)}\n`,
      'desktop/mark.svg': `${both(mark)}\n`,
      'shared/logo.ts': [
        '// Made by "npm run logo" out of logo/logo.svg. Change it there.',
        `/** Which logo.svg this is from. */\nexport const LOGO_FROM = '${stamp(source)}'`,
        `/** The mark, 32 by 32. \`dot\` is x, y and radius. */\nexport const MARK = { dot: ${JSON.stringify(mark.dot)}, rest: '${mark.paths[0]}' } as const`,
        `/** The word. Its H is the mark, and \`start\` is where the letters after it begin. */\nexport const WORD = { width: ${width}, height: ${height}, start: ${start}, dot: ${JSON.stringify(word.dot)}, h: '${word.paths[0]}', letters: '${word.paths[1]}' } as const`,
        `/** For the browser tab of a page that is one file. */\nexport const TAB_ICON = "data:image/svg+xml,${encodeURIComponent(both(small)).replaceAll('%20', ' ').replaceAll('%3D', '=').replaceAll('%3A', ':').replaceAll('%2F', '/').replaceAll('%22', "'")}"`,
      ].join('\n') + '\n',
    },
    pictures: [
      // A Mac wants room around it. Windows and Linux do not.
      ['desktop/icon.png', 1024, svg('0 0 1024 1024', onTile)],
      ['desktop/icon-full.png', 1024, svg('100 100 824 824', onTile)],
      ['desktop/trayTemplate.png', 18, bar],
      ['desktop/trayTemplate@2x.png', 36, bar],
      // A phone rounds the corners itself, and shows black where there is nothing. The two others are for web/public/app.webmanifest.
      ...[['apple-touch-icon', 180], ['app-192', 192], ['app-512', 512]].map(([name, size]) => [`web/public/${name}.png`, size, svg('0 0 180 180', `<rect width="180" height="180" fill="${TILE}"/><g transform="translate(32.7 32.7) scale(3.58)">${shapes(mark, BLUE[1], REST[1])}</g>`)]),
    ],
  }
}
export const stamp = source => createHash('sha256').update(source.replaceAll('\r\n', '\n')).digest('hex').slice(0, 12)

async function make({ app, BrowserWindow }) {
  const { texts, pictures } = all(fs.readFileSync(SOURCE, 'utf8')), put = (file, what) => { fs.writeFileSync(path.join(root, file), what); console.log(file) }
  await app.whenReady()
  const page = new BrowserWindow({ show: false })
  await page.loadURL('data:text/html,<canvas></canvas>')
  for (const [file, size, svg] of pictures) put(file, Buffer.from(await page.webContents.executeJavaScript(`(async () => {
    const picture = new Image(), canvas = document.querySelector('canvas')
    picture.src = 'data:image/svg+xml,' + encodeURIComponent(${JSON.stringify(svg.replace('<svg ', `<svg width="${size}" height="${size}" `))})
    await picture.decode()
    canvas.width = canvas.height = ${size}
    canvas.getContext('2d').drawImage(picture, 0, 0)
    return canvas.toDataURL('image/png').split(',')[1]
  })()`), 'base64'))
  for (const [file, text] of Object.entries(texts)) put(file, text)
}
// Not waited for here: Electron is only ready once this file is through.
if (process.versions.electron) void import('electron').then(async electron => { electron.app.dock?.hide(); await make(electron); electron.app.exit(0) }).catch(err => { console.error(err); process.exit(1) })
