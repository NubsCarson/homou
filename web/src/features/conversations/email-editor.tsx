import { Placeholder } from '@tiptap/extension-placeholder'
import { EditorContent, Node, useEditor, useEditorState, type Editor } from '@tiptap/react'
import { StarterKit } from '@tiptap/starter-kit'
import { Bold, Italic, Link2, List, ListOrdered, Underline, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { FieldDef } from '@shared/fields'
import { MergeMenu } from '@/components/app/merge-field'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

const htmlOf = (editor: Editor) => (editor.isEmpty ? '' : editor.getHTML())
const PROSE = 'px-3 py-2 text-sm leading-relaxed outline-none [&_a]:text-brand [&_a]:underline [&_a]:underline-offset-2 [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:font-semibold [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5 [&>*+*]:mt-3 [&_img]:inline [&_img.ProseMirror-selectednode]:ring-2 [&_img.ProseMirror-selectednode]:ring-ring [&_.is-editor-empty:first-child]:before:pointer-events-none [&_.is-editor-empty:first-child]:before:float-left [&_.is-editor-empty:first-child]:before:h-0 [&_.is-editor-empty:first-child]:before:text-muted-foreground [&_.is-editor-empty:first-child]:before:content-[attr(data-placeholder)]'

/** A picture that is part of the text itself, such as a logo under a signature. */
const Picture = Node.create({
  name: 'picture', group: 'inline', inline: true, atom: true, addAttributes: () => ({ src: {}, alt: { default: '' }, width: { default: null } }),
  parseHTML: () => [{ tag: 'img[src^="data:image/"]' }, { tag: 'img[src^="https://"]' }], renderHTML: ({ HTMLAttributes }) => ['img', HTMLAttributes],
})
export function useEmailEditor({ value, onChange, placeholder = 'Write your email', className, pictures, onKeyDown }: { value: string; onChange: (html: string) => void; placeholder?: string; className?: string; /** Keeps pictures in the text. */ pictures?: boolean; onKeyDown?: (e: KeyboardEvent, editor: Editor) => boolean }) {
  const hint = useRef(placeholder)
  hint.current = placeholder
  const [extensions] = useState(() => [
    StarterKit.configure({ heading: { levels: [2, 3] }, codeBlock: false, link: { openOnClick: false, defaultProtocol: 'https', isAllowedUri: (url, ctx) => /^\{\{[\w.]+\}\}/.test(url) || !!ctx.defaultValidate(url) } }),
    Placeholder.configure({ placeholder: () => hint.current }), ...(pictures ? [Picture] : []),
  ])
  const live = useEditor({
    extensions,
    content: value,
    editorProps: {
      attributes: { class: cn(PROSE, className), role: 'textbox', 'aria-multiline': 'true', 'aria-label': placeholder },
      handleKeyDown: (_, e): boolean => onKeyDown?.(e, last.current) ?? false,
    },
    onUpdate: ({ editor }) => onChange(htmlOf(editor)),
  }) as Editor | null
  // While its screen waits out of sight there is none (see features/needs/screens.tsx). A new one with the same text comes when the screen is back.
  const last = useRef(live!)
  if (live) last.current = live
  const editor = last.current
  useEffect(() => { if (!editor.isDestroyed && value !== htmlOf(editor)) editor.commands.setContent(value, { emitUpdate: false }) }, [value, editor])
  return editor
}

function Toggle({ label, icon: Icon, active, onClick }: { label: string; icon: LucideIcon; active?: boolean; onClick?: () => void }) {
  return <Button type="button" variant="ghost" size="icon-xs" aria-label={label} title={label} aria-pressed={active} className={cn('text-muted-foreground', active && 'bg-accent text-foreground')} onMouseDown={e => e.preventDefault()} onClick={onClick}><Icon className="size-3.5" /></Button>
}
function LinkButton({ editor, active }: { editor: Editor; active: boolean }) {
  const [open, setOpen] = useState(false)
  const [url, setUrl] = useState('')
  const apply = () => {
    const typed = url.trim()
    const href = !typed || /^(\w+:|\{\{)/.test(typed) ? typed : typed.includes('@') && !typed.includes('/') ? `mailto:${typed}` : `https://${typed}`
    const chain = editor.chain().focus().extendMarkRange('link')
    if (!href) chain.unsetLink().run()
    else if (editor.state.selection.empty && !active) chain.insertContent([{ type: 'text', text: typed, marks: [{ type: 'link', attrs: { href } }] }, { type: 'text', text: ' ' }]).run()
    else chain.setLink({ href }).run()
    setOpen(false)
  }
  return (
    <Popover open={open} onOpenChange={o => { if (o) setUrl(editor.getAttributes('link').href ?? ''); setOpen(o) }}>
      <PopoverTrigger asChild><Button type="button" variant="ghost" size="icon-xs" aria-label="Link" title="Link" className={cn('text-muted-foreground', active && 'bg-accent text-foreground')}><Link2 className="size-3.5" /></Button></PopoverTrigger>
      <PopoverContent className="flex w-80 gap-2 p-2" align="start">
        <Input autoFocus value={url} placeholder="Paste a link" aria-label="Link address" className="h-8" onChange={e => setUrl(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); apply() } }} />
        <Button type="button" size="sm" variant="outline" onClick={apply}>{active && !url.trim() ? 'Remove' : 'Add'}</Button>
      </PopoverContent>
    </Popover>
  )
}
export function FormatButtons({ editor }: { editor: Editor }) {
  const on = useEditorState({ editor, selector: ({ editor: e }) => ({ bold: e.isActive('bold'), italic: e.isActive('italic'), underline: e.isActive('underline'), bullets: e.isActive('bulletList'), numbers: e.isActive('orderedList'), link: e.isActive('link') }) })
  return (
    <>
      <Toggle label="Bold" icon={Bold} active={on.bold} onClick={() => editor.chain().focus().toggleBold().run()} />
      <Toggle label="Italic" icon={Italic} active={on.italic} onClick={() => editor.chain().focus().toggleItalic().run()} />
      <Toggle label="Underline" icon={Underline} active={on.underline} onClick={() => editor.chain().focus().toggleUnderline().run()} />
      <Toggle label="Bulleted list" icon={List} active={on.bullets} onClick={() => editor.chain().focus().toggleBulletList().run()} />
      <Toggle label="Numbered list" icon={ListOrdered} active={on.numbers} onClick={() => editor.chain().focus().toggleOrderedList().run()} />
      <LinkButton editor={editor} active={on.link} />
    </>
  )
}
export const insertText = (editor: Editor, text: string) => editor.chain().focus().insertContent({ type: 'text', text }).run()

/** Formatted text for emails, saved as HTML. `extraFields` adds more merge tags, such as earlier workflow steps. `compact` starts shorter. */
export function EmailEditor({ value, onChange, placeholder, extraFields, compact }: { value: string; onChange: (html: string) => void; placeholder?: string; extraFields?: FieldDef[]; compact?: boolean }) {
  const editor = useEmailEditor({ value, onChange, placeholder, className: compact ? 'min-h-24' : 'min-h-48' })
  return (
    <div className="rounded-md border border-input shadow-xs transition-[color,box-shadow] focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50 dark:bg-input/30">
      <div className="flex items-center gap-0.5 border-b px-1.5 py-1">
        <FormatButtons editor={editor} />
        <MergeMenu extra={extraFields} onInsert={tag => insertText(editor, tag)} className="ml-auto" />
      </div>
      <EditorContent editor={editor} />
    </div>
  )
}
