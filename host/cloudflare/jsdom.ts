import { parseHTML } from 'linkedom'

/** The few things of jsdom that the page reader uses, on linkedom, which needs neither a file system nor a virtual machine. */
export class VirtualConsole {}
export class JSDOM {
  window: any
  constructor(html: string, { url = 'about:blank' } = {}) {
    // A page that leaves out its own frame gets one, with its title where a title belongs.
    const title = /<title[^>]*>[\s\S]*?<\/title>/i.exec(html)?.[0] ?? ''
    const { document } = parseHTML(/<html[\s>]/i.test(html) ? html : `<!doctype html><html><head>${title}</head><body>${html.replace(title, '')}</body></html>`)
    const base = document.querySelector('base[href]')?.getAttribute('href')
    const baseURI = URL.canParse(base ?? '', url) ? new URL(base ?? '', url).href : url
    Object.defineProperty(document, 'baseURI', { value: baseURI, configurable: true })
    Object.defineProperty(document, 'documentURI', { value: url, configurable: true })
    this.window = { document, close() {} }
  }
}
