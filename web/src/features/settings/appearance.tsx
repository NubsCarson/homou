import { ImagePlus, Monitor } from 'lucide-react'
import { useTheme } from 'next-themes'
import { RadioGroup as Radio } from 'radix-ui'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import { showError } from '@/lib/api'
import { macApp, tellApp } from '@/features/leads/app'
import { fade, loadPicture, ownPicture, setLook, setOwnPicture, useLook, useShown, type Look } from '@/lib/look'
import { paint, SCENES, type SceneKey } from '@/lib/scenes'
import { Group } from './group'

const THEMES = [['light', 'Light'], ['dark', 'Dark'], ['system', 'Same as the computer']] as const
const CHOICE = 'group/choice block text-left outline-none'
const FRAME = 'relative block overflow-hidden rounded-lg ring-1 ring-foreground/10 transition-shadow group-hover/choice:ring-foreground/25 group-focus-visible/choice:ring-[3px] group-focus-visible/choice:ring-ring/50 group-data-[state=checked]/choice:ring-2 group-data-[state=checked]/choice:ring-brand'

export function AppearanceSettings() {
  const { theme = 'system', setTheme } = useTheme(), look = useLook(), shown = useShown()
  const picker = useRef<HTMLInputElement>(null), own = ownPicture()
  const [mine, setMine] = useState<HTMLImageElement | null>(null)
  useEffect(() => { if (own) loadPicture(own).then(setMine, () => {}) }, [own])
  const pick = async (theme: string) => {
    // The app's window tells the page what the computer has, but only after it stopped asking for light or dark itself.
    if (theme === 'system' && macApp?.glass != null) { await tellApp({ do: 'look', glass: shown.desktop, theme }); await new Promise(done => setTimeout(done, 60)) }
    void fade(() => setTheme(theme))
  }
  return (
    <div className="space-y-10">
      <Radio.Root value={theme} onValueChange={theme => void pick(theme)} aria-label="Light or dark" className="grid max-w-3xl grid-cols-2 gap-4 sm:grid-cols-3">
        {THEMES.map(([value, label]) => (
          <Radio.Item key={value} value={value} className={CHOICE}>
            <span className={`${FRAME} aspect-[8/5]`}>
              {value !== 'dark' && <Mini look={look} own={mine} glass={shown.glass} dark={false} />}
              {value !== 'light' && <Mini look={look} own={mine} glass={shown.glass} dark half={value === 'system'} />}
            </span>
            <span className="mt-2 block text-center text-[13px] text-muted-foreground group-data-[state=checked]/choice:font-medium group-data-[state=checked]/choice:text-foreground">{label}</span>
          </Radio.Item>
        ))}
      </Radio.Root>
      <Group id="glass" title="Glass" description="The menu, lists and everything that floats turn to glass. What you read and write stays calm."
        actions={<Switch checked={look.glass} onCheckedChange={glass => void fade(() => setLook({ glass }))} aria-label="Glass" />}>
        {look.glass && (shown.glass ? (
          <div className="space-y-6">
            <div className="flex max-w-md items-center gap-4 text-[13px] text-muted-foreground">
              Frosted
              <Slider aria-label="How clear the glass is" aria-valuetext={`${Math.round(look.clear * 100)}% clear`} min={0} max={1} step={0.05} value={[look.clear]} onValueChange={([clear]) => setLook({ clear })} />
              Clear
            </div>
            {shown.desktop ? <p className="flex items-center gap-2 text-[13px] text-muted-foreground"><Monitor className="size-4 shrink-0" />Your desktop shines through. In full screen, where nothing is behind the window, a picture takes its place.</p> : (
              <Radio.Root value={look.behind} onValueChange={behind => (behind === 'own' && !own ? picker.current?.click() : void fade(() => setLook({ behind: behind as Look['behind'] })))} aria-label="What lies behind the glass" className="cols-32 gap-3 max-sm:grid-cols-3">
                {(Object.keys(SCENES) as SceneKey[]).map(key => <Behind key={key} value={key} label={SCENES[key].label}><Scene scene={key} dark={shown.dark} /></Behind>)}
                <Behind value="own" label="Your picture" onClick={() => { if (look.behind === 'own') picker.current?.click() }}>
                  {own ? <img src={own} alt="" className="size-full object-cover" /> : <span className="grid size-full place-items-center bg-muted text-muted-foreground"><ImagePlus className="size-5" /></span>}
                </Behind>
              </Radio.Root>
            )}
          </div>
        ) : <p className="text-[13px] text-pretty text-muted-foreground">Your computer is set to less transparency or more contrast, so everything stays solid. Glass comes back when you turn that off there.</p>)}
        <input ref={picker} type="file" accept="image/*" hidden aria-label="Your picture" onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) setOwnPicture(file).catch(showError) }} />
      </Group>
      <p className="text-[13px] text-muted-foreground">All of this is only for this computer.</p>
    </div>
  )
}

const Behind = ({ value, label, onClick, children }: { value: string; label: string; onClick?: () => void; children: ReactNode }) => (
  <Radio.Item value={value} onClick={onClick} className={CHOICE}><span className={`${FRAME} aspect-[8/5]`}>{children}</span><span className="mt-1.5 block truncate text-center text-xs text-muted-foreground group-data-[state=checked]/choice:font-medium group-data-[state=checked]/choice:text-foreground">{label}</span></Radio.Item>
)
function Scene({ scene, dark }: { scene: SceneKey; dark: boolean }) {
  const src = useMemo(() => paint({ scene, dark, clear: 1 }, 240, 150, false), [scene, dark])
  return <img src={src} alt="" className="size-full object-cover" />
}

/** The CRM, very small, the way it would look. */
function Mini({ look: { behind: scene, clear }, own: mine, glass, dark, half }: { look: Look; own: HTMLImageElement | null; glass: boolean; dark: boolean; half?: boolean }) {
  const own = scene === 'own' ? mine : null, desk = useMemo(() => (glass ? paint({ scene, own, dark, clear: 1 }, 240, 150, false) : ''), [scene, own, dark, glass])
  const pane = useMemo(() => (glass ? paint({ scene, own, dark, clear }, 240, 150) : ''), [scene, own, dark, glass, clear])
  const line = (width: string, strong?: boolean) => <span className="block h-[3px] rounded-full" style={{ width, background: dark ? `rgb(255 255 255 / ${strong ? 0.75 : 0.28})` : `rgb(20 20 25 / ${strong ? 0.7 : 0.22})` }} />
  return (
    <span aria-hidden className="absolute inset-0 bg-cover" style={{ background: glass ? `url(${desk}) center / cover` : dark ? '#2b2b30' : '#e4e4e8', clipPath: half ? 'polygon(100% 0, 100% 100%, 0 100%)' : undefined }}>
      <span className={`absolute inset-x-[9%] top-[13%] bottom-[-8%] overflow-hidden rounded-md shadow-lg ${glass ? 'glass' : ''} ${dark ? 'dark' : ''}`} style={glass ? { backgroundImage: `url(${pane})` } : { background: dark ? '#0f0f11' : '#fbfbfc' }}>
        <span className="absolute inset-0 flex gap-[3%] p-[4%] pb-0" style={glass ? { background: 'var(--pane)' } : undefined}>
          <span className="flex w-[24%] flex-col gap-1.5 pt-1">
            <span className="mb-0.5 flex h-2.5 items-center rounded-[3px] px-1" style={{ background: glass ? dark ? '#f4f4f5' : '#fff' : dark ? '#2a2a2f' : '#ececef' }}><span className="block h-[3px] w-2/3 rounded-full" style={{ background: glass || !dark ? 'rgb(20 20 25 / 0.7)' : 'rgb(255 255 255 / 0.75)' }} /></span>
            {line('70%')}{line('80%')}{line('55%')}{line('75%')}{line('60%')}
          </span>
          <span className="flex-1 space-y-2 rounded-t-[5px] p-[5%]" style={{ background: glass ? 'var(--work)' : dark ? '#0f0f11' : '#fff', boxShadow: `0 0 0 1px rgb(${dark ? '255 255 255' : '20 20 25'} / 0.08)` }}>
            {line('45%', true)}{line('90%')}{line('80%')}{line('86%')}{line('60%')}{line('78%')}
          </span>
        </span>
      </span>
    </span>
  )
}
