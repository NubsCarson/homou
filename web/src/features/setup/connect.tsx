import { ArrowRight, Check } from 'lucide-react'
import { Link } from 'react-router'
import { cardLink } from '@shared/connections'
import { isCompany } from '@shared/models'
import { lookUp } from '@shared/needs'
import type { SetupView } from '@shared/views'
import { ConnectionFace, ConnectionTopics, WHOLE } from '@/features/settings/connection-topics'

export function ConnectCards({ connected }: { connected: SetupView['connected'] }) {
  return (
    <ConnectionTopics isOn={c => connected[c.key]} split="sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-x-5">
      {c => (
        <ConnectionFace connection={c} costs={[c.costs, !connected[c.key] && !isCompany(c.key) && lookUp(c.key)?.takes].filter(Boolean).join(' · ')} title={<Link to={cardLink(c.key)} className={WHOLE}>{c.name}</Link>}>
          {connected[c.key] ? <span className="flex items-center gap-1 text-success"><Check className="size-3.5" />Connected</span> : <ArrowRight aria-hidden className="size-4 opacity-60 transition-opacity group-hover:opacity-100" />}
        </ConnectionFace>
      )}
    </ConnectionTopics>
  )
}
