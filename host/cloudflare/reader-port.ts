/** page-reader.ts listens to a thread. Here it is asked directly. */
export const port: { hear?: (job: unknown) => Promise<void>; answer?: (value: unknown) => void } = {}
export const parentPort = { on: (_: string, fn: any) => { port.hear = fn }, postMessage: (value: unknown) => port.answer!(value) }
