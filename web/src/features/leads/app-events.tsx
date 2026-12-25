import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { macApp, tellApp, useAppAbout } from './app'

/** What the desktop app has to say, wherever you are in the CRM. */
export function AppEvents() {
  const navigate = useNavigate(), { pathname } = useLocation(), at = useRef(pathname)
  at.current = pathname
  const update = useAppAbout()?.update, version = update?.state === 'ready' ? update.version : null
  // Settings, Data says it by itself.
  useEffect(() => { if (version && at.current !== '/settings/data') toast(`Version ${version} is here`, { id: 'update', duration: Infinity, closeButton: true, description: 'The CRM closes and opens again. That takes a few seconds.', action: { label: 'Update now', onClick: () => void tellApp({ do: 'update' }) } }) }, [version])
  useEffect(() => macApp?.listen(news => {
    if (news.on === 'saved') toast.success(`${news.name} is in your Downloads`, { action: { label: 'Show', onClick: () => void tellApp({ do: 'reveal', key: news.key }) } })
    if (news.on === 'failed') toast.error(news.text)
    if (news.on === 'go') void navigate(news.to)
    if (news.on === 'outside') toast('Carry on in your browser', { id: 'outside', description: `${news.host} opened there. This page updates by itself when you are done.` })
    // On the page itself a bar says so.
    if (news.on === 'export' && at.current !== '/leads') toast.success(`${news.name} is here`, { duration: 15_000, action: { label: 'Open', onClick: () => void navigate(`/leads?exports=${news.fileId}`) } })
  }), [navigate])
  return null
}
