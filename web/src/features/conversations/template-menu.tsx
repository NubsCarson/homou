import { useQuery } from '@tanstack/react-query'
import { FileText, Settings2 } from 'lucide-react'
import { useNavigate } from 'react-router'
import type { Template } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { api, qs } from '@/lib/api'
import { plainText, readable } from './data'

export const useTemplates = (channel?: 'sms' | 'email') => useQuery({ queryKey: ['templates', channel ?? 'all'], queryFn: () => api.get<Template[]>(`/templates${qs({ channel })}`) })

export function TemplateMenu({ channel, open, onOpenChange, onPick, onClosed }: { channel: 'sms' | 'email'; open: boolean; onOpenChange: (open: boolean) => void; onPick: (template: Template) => void; onClosed: () => void }) {
  const { data: templates = [] } = useTemplates(channel)
  const navigate = useNavigate()
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild><Button type="button" variant="ghost" size="icon-xs" aria-label="Templates" title="Templates (type / in an empty message)" className="text-muted-foreground"><FileText className="size-3.5" /></Button></PopoverTrigger>
      <PopoverContent align="start" side="top" className="w-80 p-0" onCloseAutoFocus={e => { e.preventDefault(); onClosed() }}>
        <Command>
          <CommandInput placeholder="Find a template" />
          <CommandList>
            <CommandEmpty>{templates.length ? 'Nothing found' : `No ${channel === 'sms' ? 'text' : 'email'} templates yet`}</CommandEmpty>
            <CommandGroup>
              {templates.map(t => (
                <CommandItem key={t.id} value={`${t.name} ${t.id}`} onSelect={() => { onOpenChange(false); onPick(t) }}>
                  <span className="min-w-0"><span className="block truncate">{t.name}</span><span className="block truncate text-xs text-muted-foreground">{readable(t.subject || (channel === 'email' ? plainText(t.body) : t.body))}</span></span>
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandSeparator />
            <CommandGroup><CommandItem value="edit templates" onSelect={() => navigate('/settings/templates')}><Settings2 />Edit templates</CommandItem></CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
