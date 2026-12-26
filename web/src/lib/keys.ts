const MAC = /Mac|iPhone|iPad/.test(navigator.platform)
/** Whether this page was opened at the door where everybody signs in. */
export const TEAM_DOOR = globalThis.document?.documentElement?.dataset?.door === 'team'
/** What to do when the CRM does not answer, on this kind of computer. Whoever signs in from outside cannot start it. */
export const START_IT = TEAM_DOOR ? 'Check your internet connection' : /Electron/.test(navigator.userAgent) ? 'Open the app again' : MAC ? 'Open "Start Homou" on your computer' : 'Run "npm start" in the folder of the CRM'
/** What to do with a line for a terminal, on this kind of computer. The line follows. */
export const IN_TERMINAL = MAC ? 'Open Terminal, paste this and press Return' : /Win/.test(navigator.platform) ? 'Open PowerShell, paste this and press Enter' : 'Open a terminal, paste this and press Enter'
/** A shortcut the way this computer writes it: "⇧⌘Z" on a Mac, "Ctrl+Shift+Z" anywhere else. */
export const keys = (combo: string) => (MAC ? combo : `${combo.includes('⌘') ? 'Ctrl+' : ''}${combo.includes('⇧') ? 'Shift+' : ''}${combo.replace(/[⌘⇧]\s?/g, '').replace('↵', 'Enter')}`)
