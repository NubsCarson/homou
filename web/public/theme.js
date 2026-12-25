// Puts light or dark, and glass, on the page before anything is painted. web/src/lib/look.ts keeps what this reads and calls it again after a change.
// next-themes does the first with an inline script, which the page's security policy blocks.
document.documentElement.classList.toggle('app', !!window.crmApp)
function showLook(look = JSON.parse(localStorage.getItem('look') ?? '{}'), theme = localStorage.getItem('theme')) {
  const root = document.documentElement, is = query => matchMedia(query).matches
  const dark = theme === 'dark' || (theme !== 'light' && is('(prefers-color-scheme: dark)'))
  root.classList.toggle('dark', dark)
  root.style.colorScheme = dark ? 'dark' : 'light'
  // Who asked the computer for less see-through or more contrast gets the solid look.
  const glass = !!look.glass && !is('(prefers-reduced-transparency: reduce)') && !is('(prefers-contrast: more)') && !is('(forced-colors: active)')
  // The app's window can be see-through itself, so what shines through is the desktop. Everywhere else it is a picture, also in full screen, where the
  // window's own buttons are gone and nothing is behind it.
  const desktop = glass && !!window.crmApp?.glass && navigator.windowControlsOverlay?.visible !== false, picture = glass && !desktop && localStorage.getItem(dark ? 'look-dark' : 'look-light')
  root.classList.toggle('glass', glass)
  root.classList.toggle('see-through', desktop)
  root.style.setProperty('--clear', look.clear ?? 0.2)
  root.style.backgroundImage = picture ? `url(${picture})` : ''
  return (showLook.last = { glass, desktop, dark })
}
{
  // The opening is dark, and its light breathes by the clock, so it goes on from one page to the next. In the app it was there before this page.
  const root = document.documentElement
  if (root.dataset.opening) { root.style.setProperty('--beat', `-${Date.now() % 2400}ms`); if (window.crmApp) root.dataset.seen = ''; showLook({}, 'dark') } else showLook()
}
