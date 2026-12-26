import type { Stale } from '@shared/team'
import type { Workflow, WorkflowGraph } from '@shared/types'

/** `openedAt`: what the steps looked like here before these changes. */
export type Patch = { graph?: WorkflowGraph; name?: string; openedAt?: number }
export type DraftState = {
  graph: WorkflowGraph; name: string
  save: 'saved' | 'saving' | 'failed'
  canUndo: boolean; canRedo: boolean
  /** A teammate saved the steps meanwhile. Nothing is saved from here until somebody says what counts. */
  stale?: Stale
}
/** `LONGEST`: someone who keeps typing is saved in between, so the preview keeps up. */
const WAIT = 400, LONGEST = 1200, MERGE = 1500, KEEP = 100

/** The name and the steps being edited. Settings count at once and are saved on their own. What is on screen, how to go back, and a queue that saves by itself, one request at a time. */
export class Draft {
  state: DraftState
  private past: WorkflowGraph[] = []
  private future: WorkflowGraph[] = []
  private last = { key: '', at: 0 }
  private savedAt: number
  private pending: Patch = {}
  private timer: ReturnType<typeof setTimeout> | undefined
  private since = 0
  private busy: Promise<void> | null = null
  private listeners = new Set<() => void>()
  private send: (patch: Patch) => Promise<Workflow>

  constructor(w: Workflow, send: (patch: Patch) => Promise<Workflow>) {
    this.send = send
    this.savedAt = w.updatedAt
    this.state = { graph: w.draft, name: w.name, save: 'saved', canUndo: false, canRedo: false }
  }
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  snapshot = () => this.state
  get graph() { return this.state.graph }
  private set(patch: Partial<DraftState>) {
    this.state = { ...this.state, ...patch, canUndo: this.past.length > 0, canRedo: this.future.length > 0 }
    for (const fn of this.listeners) fn()
  }

  /** Edits with the same key in quick succession, such as typing, are undone together. */
  edit = (change: (graph: WorkflowGraph) => WorkflowGraph, key = '') => {
    const before = this.graph, next = change(before)
    if (next === before) return
    const now = Date.now()
    if (!key || key !== this.last.key || now - this.last.at > MERGE) this.past = [...this.past.slice(1 - KEEP), before]
    this.last = { key, at: now }
    this.future = []
    this.show(next)
  }
  undo = () => this.step(this.past, this.future)
  redo = () => this.step(this.future, this.past)
  private step(from: WorkflowGraph[], to: WorkflowGraph[]) {
    const graph = from.pop()
    if (!graph) return
    to.push(this.graph)
    this.last = { key: '', at: 0 }
    this.show(graph)
  }
  private show(graph: WorkflowGraph) { this.set({ graph }); this.queue({ graph }) }
  setName = (name: string) => { this.set({ name }); this.queue({ name }) }

  // ---- Saving ----

  private queue(patch: Patch) {
    if (!Object.keys(this.pending).length) this.since = Date.now()
    Object.assign(this.pending, patch)
    this.set({ save: 'saving' })
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.flush().catch(() => {}), Math.max(0, Math.min(WAIT, this.since + LONGEST - Date.now())))
  }
  get unsaved() { return !!this.busy || Object.keys(this.pending).length > 0 }
  /** Saves what is waiting right now. Rejects when it could not be saved, and keeps it for the next try. */
  flush = async (): Promise<void> => {
    clearTimeout(this.timer)
    if (this.busy) { await this.busy.catch(() => {}); return this.flush() }
    if (!Object.keys(this.pending).length) return
    if (this.state.stale) throw new Error(`${this.state.stale.by} changed the steps. Say first which ones count.`)
    const patch = this.pending
    this.pending = {}
    this.busy = this.send(patch.graph ? { ...patch, openedAt: this.savedAt } : patch).then(w => { this.savedAt = w.updatedAt })
    try { await this.busy } catch (err) {
      this.pending = { ...patch, ...this.pending }
      const { code, data } = err as { code?: string; data?: Stale }
      this.set({ save: 'failed', ...(code === 'stale' && { stale: data }) })
      throw err
    } finally { this.busy = null }
    if (Object.keys(this.pending).length) return this.flush()
    this.set({ save: 'saved' })
  }
  /** What a teammate made of it counts. What was here can still be brought back with Undo. */
  take(w: Workflow) { clearTimeout(this.timer); this.pending = {}; this.savedAt = 0; this.set({ stale: undefined, save: 'saved' }); this.adopt(w) }
  /** Something else changed it, such as another tab. What is being typed here always wins. */
  adopt(w: Workflow) {
    if (this.unsaved || w.updatedAt <= this.savedAt) return
    this.savedAt = w.updatedAt
    if (JSON.stringify(w.draft) !== JSON.stringify(this.graph)) { this.past = [...this.past, this.graph]; this.future = []; this.set({ graph: w.draft }) }
    this.set({ name: w.name })
  }
}
