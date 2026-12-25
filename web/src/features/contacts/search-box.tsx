import { useEffect, useRef, useState } from 'react'
import { SearchInput } from '@/components/app/search-input'
import { keysBusy } from './record-table'

/** Types freely and searches a moment later. "/" jumps here. */
export function SearchBox({ value, onChange, placeholder = 'Search contacts' }: { value: string; onChange: (value: string | null) => void; placeholder?: string }) {
  const input = useRef<HTMLInputElement>(null)
  const [text, setText] = useState(value)
  const sent = useRef(value)
  useEffect(() => { if (value !== sent.current) { sent.current = value; setText(value) } }, [value])
  useEffect(() => {
    if (text.trim() === sent.current) return
    const timer = setTimeout(() => { sent.current = text.trim(); onChange(text.trim() || null) }, 180)
    return () => clearTimeout(timer)
  }, [text, onChange])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === '/' && !keysBusy(e)) { e.preventDefault(); input.current?.focus() } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return (
    <SearchInput ref={input} placeholder={placeholder} value={text} onChange={setText} onKeyDown={e => { if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); e.currentTarget.blur() } }} className="max-sm:w-auto max-sm:flex-1" />
  )
}
