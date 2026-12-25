import type { AppAbout } from '@shared/leads'
import { Wordmark } from '@/components/app/logo'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { tellApp, useAppAbout } from '@/features/leads/app'
import { Group } from './group'

const says = ({ update: { state, version: next } }: AppAbout) => ({
  off: 'This copy was not downloaded, so it does not look for new versions.',
  current: 'You have the newest version.',
  checking: 'Looking for a new version',
  getting: `Getting version ${next}. You can go on working.`,
  ready: `Version ${next} is ready. The CRM closes and opens again, which takes a few seconds.`,
  'by-hand': `Version ${next} is there. Download it, quit this one, then put the new one in its place. Your data stays.`,
  failed: `${next ? `Version ${next} could not be installed` : 'New versions could not be looked up'}. Check your internet connection, then try again.`,
})[state]

/** Only in the app people download. */
export function DesktopApp() {
  const app = useAppAbout()
  if (!app) return null
  const { state } = app.update, busy = state === 'checking' || state === 'getting'
  return (
    <Group id="app" title="This app">
      <div className="divide-y rounded-lg border">
        <div className="flex min-h-14 items-center gap-3 px-4 py-2.5"><Wordmark /><span className="text-[13px] text-muted-foreground tabular-nums">Version {app.version}</span></div>
        <div className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5">
          <p className="min-w-52 flex-1 text-pretty" role="status">{says(app)}</p>
          {state === 'ready' ? <Button size="sm" onClick={() => void tellApp({ do: 'update' })}>Update now</Button>
            : state === 'by-hand' ? <Button variant="outline" size="sm" onClick={() => void tellApp({ do: 'update' })}>Download</Button>
              : state !== 'off' && <Button variant="outline" size="sm" disabled={busy} onClick={() => void tellApp({ do: 'check' })}>{busy && <Spinner />}Check for updates</Button>}
        </div>
        <div className="flex min-h-14 items-center gap-3 px-4 py-2.5">
          <label htmlFor="with-computer" className="min-w-0 flex-1"><span className="block">Open it when the computer starts</span><span className="block text-[13px] text-pretty text-muted-foreground">Without a window, so what you planned still goes out.</span></label>
          <Switch id="with-computer" checked={app.withComputer} onCheckedChange={on => void tellApp({ do: 'with-computer', on })} />
        </div>
      </div>
    </Group>
  )
}
