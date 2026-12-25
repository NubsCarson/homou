// The screen before the CRM is there. What to say comes with the address, and every button only says which one it was.
const said = new URLSearchParams(location.search), at = id => document.getElementById(id), trouble = said.has('trouble')
document.body.classList.toggle('opening', said.has('opening'))
// It breathes by the clock, so the next page goes on where this one stops.
document.body.style.setProperty('--beat', `-${Date.now() % 2400}ms`)
at('title').textContent = said.get('title')
at('text').textContent = said.get('text')
at('main').className = trouble ? '' : 'busy'
at('buttons').hidden = !trouble
at('command').textContent = said.get('command')
at('command').hidden = at('copy').hidden = !said.get('command')
at('link').textContent = said.get('link')
at('link').hidden = !said.get('link')
at('log').hidden = !said.get('log')
at('update').textContent = said.get('update')
at('update').hidden = !said.get('update')
at('close').hidden = !said.get('close')
// One of them is the main one.
if (said.get('update')) at('close').className = ''
if (said.get('update') || said.get('close')) at('again').className = ''
for (const button of document.querySelectorAll('button')) button.addEventListener('click', () => { void window.crmStart.press(button.id); if (button.id === 'copy') button.textContent = 'Copied' })
