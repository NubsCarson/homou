const MAC = /Mac|iPhone|iPad/.test(navigator.platform)
/** What to do when the CRM has stopped, on this kind of computer. */
export const START_IT = /Electron/.test(navigator.userAgent) ? 'Open the app again' : MAC ? 'Open "Start Homou" on your computer' : 'Run "npm start" in the folder of the CRM'
/** A shortcut the way this computer writes it: "⇧⌘Z" on a Mac, "Ctrl+Shift+Z" anywhere else. */
export const keys = (combo: string) => (MAC ? combo : `${combo.includes('⌘') ? 'Ctrl+' : ''}${combo.includes('⇧') ? 'Shift+' : ''}${combo.replace(/[⌘⇧]\s?/g, '').replace('↵', 'Enter')}`)
