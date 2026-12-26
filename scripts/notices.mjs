// Writes THIRD-PARTY-NOTICES.txt: whose work is inside Homou, and on what terms. Run "npm run notices" after a package was added or updated.
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..'), at = (...parts) => path.join(root, ...parts), read = file => fs.readFileSync(file, 'utf8')
export const FILE = at('THIRD-PARTY-NOTICES.txt')

/** Folders in node_modules whose code people get: what the server needs, what the screens are built from, and everything those need. */
export function shipped() {
  const { packages } = JSON.parse(read(at('package-lock.json'))), own = packages[''], found = new Set()
  // The screens, and what goes online with the CRM (scripts/build-cloudflare.mjs).
  const sources = ['web', 'host'].flatMap(dir => fs.readdirSync(at(dir), { recursive: true }).map(String).filter(f => /\.(tsx?|css)$/.test(f)).map(f => read(at(dir, f)))).join('\n')
  const inScreens = name => new RegExp(`(?:from|import)\\s*\\(?\\s*["']${name}["'/]`).test(sources)
  const add = (name, from) => {
    // Node looks next to the package first, and then further up.
    let dir = from
    while (dir && !packages[`${dir}/node_modules/${name}`]) dir = dir.includes('/node_modules/') ? dir.slice(0, dir.lastIndexOf('/node_modules/')) : ''
    const key = dir ? `${dir}/node_modules/${name}` : `node_modules/${name}`, p = packages[key]
    // Claude Code itself is left out of the app (desktop/download.mjs), and types are only there while building.
    if (!p || found.has(key) || /claude-agent-sdk-/.test(name) || name.startsWith('@types/')) return
    found.add(key)
    for (const next of Object.keys({ ...p.dependencies, ...p.peerDependencies })) if (!p.peerDependenciesMeta?.[next]?.optional) add(next, key)
  }
  for (const name of [...Object.keys(own.dependencies), ...Object.keys(own.devDependencies).filter(inScreens)]) add(name, '')
  return [...found].map(dir => ({ dir, name: dir.slice(dir.lastIndexOf('node_modules/') + 13), version: packages[dir].version, license: packages[dir].license ?? 'see below' })).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.version < b.version ? -1 : 1))
}
export const line = p => `${p.name} ${p.version} (${p.license})`

const MIT = who => `MIT License\n\nCopyright (c) ${who}\n\n${read(at('LICENSE')).split('\n').slice(4).join('\n')}`
const ISC = who => `ISC License\n\nCopyright (c) ${who}\n\nPermission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.\n\nTHE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.`
const BSD3 = who => `BSD 3-Clause License\n\nCopyright (c) ${who}\n\nRedistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:\n\n1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.\n\n2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.\n\n3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.\n\nTHIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`
const OWN_WORDS = { MIT, ISC, 'BSD-3-Clause': BSD3 }
/** The words of the licence as they come with the package. A few forget to bring them, and then it is what they name, with who wrote it. */
function termsOf({ dir, name, license }) {
  const texts = fs.readdirSync(at(dir)).filter(f => /^(licen[cs]e|copying|notice)/i.test(f) && fs.statSync(at(dir, f)).isFile()).sort().map(f => read(at(dir, f)).trim())
  if (texts.length) return texts.join('\n\n')
  const readme = fs.readdirSync(at(dir)).find(f => /^readme/i.test(f)), said = readme && /permission is hereby granted/i.test(read(at(dir, readme))) ? read(at(dir, readme)).split(/^#+.*licen[cs]e.*$/im).at(-1).trim() : ''
  if (said) return said
  const { author, repository } = JSON.parse(read(at(dir, 'package.json'))), who = [(typeof author === 'string' ? author : author?.name)?.replace(/\s*<.*/, '') ?? `the authors of ${name}`, String(repository?.url ?? repository ?? '').replace(/^git\+|\.git$/g, '')].filter(Boolean).join(', ')
  if (OWN_WORDS[license]) return OWN_WORDS[license](who)
  if (license === 'Apache-2.0') return `Copyright ${who}\n\nLicensed under the Apache License, Version 2.0. Its full text is in this file under @mozilla/readability.`
  throw new Error(`${name} does not say on what terms it may be used`)
}

const HEAD = `What is inside Homou and was made by others

Homou itself is under the MIT License, see LICENSE. It contains the software below, each under its own terms.
Made by "npm run notices". Do not change it by hand.

- Electron and Chromium, in the app that is downloaded: their notices are files of their own in the app, LICENSE.electron.txt and LICENSES.chromium.html.
- The components in web/src/components/ui come from shadcn/ui, MIT License, Copyright (c) 2023 shadcn.
- unpdf contains PDF.js, Copyright Mozilla Foundation, Apache License 2.0.
- Where a package offers a choice of licences, Homou uses MIT or Apache-2.0.
- @anthropic-ai/claude-agent-sdk is not open source. It belongs to Anthropic, and Anthropic's terms count for it: https://code.claude.com/docs/en/legal-and-compliance
- The names and logos of other companies belong to them and are under none of these licences. They only say what can be connected.
`
if (process.argv[1] === import.meta.filename) {
  const rule = '='.repeat(80), byText = Map.groupBy(shipped(), p => termsOf(p).replace(/\r\n/g, '\n'))
  fs.writeFileSync(FILE, `${HEAD}\n${[...byText].map(([text, list]) => `${rule}\n${[...new Set(list.map(line))].join('\n')}\n${rule}\n\n${text}\n`).join('\n')}`)
  console.log(`${[...byText.values()].flat().length} packages, ${byText.size} different texts`)
}
