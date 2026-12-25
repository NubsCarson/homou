import type { FileRow } from '@shared/types'
import { api, uploadFile } from '@/lib/api'
import { setDraft, type Adding } from './store'

const MAX = 20 * 1024 * 1024
/** AI looks at pictures at up to about this size. Anything bigger only takes longer. */
const SIDE = 2400
/** Phone photos are huge, so they are made smaller before they are sent. A kind the browser cannot draw goes as it is, and the server says what to do. */
async function lighter(file: File): Promise<File> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) return file
  try {
    const picture = await createImageBitmap(file), scale = SIDE / Math.max(picture.width, picture.height)
    if (scale >= 1 && file.size < 5_000_000) return file
    const canvas = new OffscreenCanvas(Math.round(picture.width * Math.min(1, scale)), Math.round(picture.height * Math.min(1, scale)))
    canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height)
    // PNG keeps the letters in a screenshot sharp. A photo is better off as JPEG.
    const type = file.type === 'image/png' && file.size < 5_000_000 ? 'image/png' : 'image/jpeg'
    return new File([await canvas.convertToBlob({ type, quality: 0.88 })], type === file.type ? file.name : file.name.replace(/\.\w+$/, '.jpg'), { type })
  } catch { return file }
}

/** Why AI cannot use a file, said as soon as it is added. The server looks again. */
async function wrong(file: File): Promise<string | null> {
  if (file.size > MAX) return 'Bigger than 20 MB'
  if (!file.size) return 'This file is empty'
  if (/^image\/(png|jpeg|gif|webp)$|^application\/pdf$|wordprocessingml/.test(file.type) || /\.docx$/i.test(file.name)) return null
  if (/^image\/(?!svg)/.test(file.type) || /\.hei[cf]$/i.test(file.name)) return 'Save it as JPG or PNG first'
  const start = new Uint8Array(await file.slice(0, 8000).arrayBuffer())
  return start.includes(0) && !(start[0] === 0xff && start[1] === 0xfe) ? 'AI cannot read this kind' : null
}

/** Puts files in the box and uploads them right away, so sending does not have to wait for it. */
export function addFiles(threadId: string | null, files: Iterable<File>) {
  for (const file of files) {
    const key = crypto.randomUUID(), set = (patch: Partial<Adding>) => setDraft(threadId, d => ({ files: d.files.map(f => (f.key === key ? { ...f, ...patch } : f)) }))
    setDraft(threadId, d => ({ files: [...d.files, { key, name: file.name || 'Picture', mime: file.type, size: file.size, ...(/^image\/(png|jpeg|gif|webp)$/.test(file.type) ? { preview: URL.createObjectURL(file) } : {}) }] }))
    void (async () => {
      try {
        const error = await wrong(file)
        set(error ? { error } : { row: await uploadFile<FileRow>(await lighter(file), { folder: 'Ask AI' }) })
      } catch (err) { set({ error: err instanceof Error ? err.message : 'Not added' }) }
    })()
  }
}
export function dropFile(threadId: string | null, file: Adding) {
  setDraft(threadId, d => ({ files: d.files.filter(f => f.key !== file.key) }))
  // It was only here for this question.
  if (file.row) api.del(`/files/${file.row.id}`).catch(() => { /* it stays in Files, where it can be deleted */ })
}
