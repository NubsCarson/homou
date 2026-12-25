import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import type { Editor } from '@tiptap/react'
import { useEffect, useRef } from 'react'

const TAGS = /\{\{(?:[^{}]|\{\{[^{}]*\}\})*\}\}/g, KEY = new PluginKey('tag-marks')
/** The same chip for a tag in a subject. */
export const CHIP = 'rounded-[5px] bg-brand-soft px-1 text-brand'
/** The letters stay in the text at no size, so copying, saving and undo know nothing of this. */
const LOOK = 'cursor-text text-[0px] before:rounded-[5px] before:bg-brand-soft before:px-1 before:text-[13px] before:text-brand before:content-[attr(data-label)]'
const isRotation = (tag: string) => /^\{\{\s*RANDOM\s*\|/i.test(tag)
/** "First name" for {{contact.first_name | there}}, and "Hi / Hello" for words that rotate. */
export function tagName(tag: string, nameOf: (path: string) => string) {
  const inside = tag.slice(2, -2).trim()
  if (isRotation(tag)) return inside.replace(/^RANDOM\s*\|/i, '').replace(TAGS, t => nameOf(t.slice(2, -2).split('|')[0].trim())).split('|').map(o => o.trim()).filter(Boolean).join(' / ')
  return nameOf(inside.split('|')[0].trim())
}
/** Cuts a line of text at its tags. Every second piece is one. */
export const cutTags = (text: string) => { const out: string[] = []; let at = 0; for (const m of text.matchAll(TAGS)) { out.push(text.slice(at, m.index), m[0]); at = m.index + m[0].length } return [...out, text.slice(at)] }

/** Shows merge tags and rotating words by their name. With the cursor in one it is plain text again, ready to be changed. */
export function useTagMarks(editor: Editor, nameOf: (path: string) => string) {
  const name = useRef(nameOf)
  useEffect(() => { name.current = nameOf; if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(KEY, true)) }, [nameOf, editor])
  useEffect(() => {
    editor.registerPlugin(new Plugin({ key: KEY, props: { decorations: ({ doc, selection }) => {
      const out: Decoration[] = []
      doc.descendants((node, at) => {
        if (node.isText) for (const m of node.text!.matchAll(TAGS)) {
          const from = at + m.index, to = from + m[0].length, inside = editor.isFocused && selection.from <= to && selection.to >= from
          out.push(Decoration.inline(from, to, inside ? { class: 'text-brand' } : { class: LOOK, 'data-label': tagName(m[0], name.current), title: m[0] }))
        }
      })
      return DecorationSet.create(doc, out)
    } } }))
    return () => { if (!editor.isDestroyed) editor.unregisterPlugin(KEY) }
  }, [editor])
}
