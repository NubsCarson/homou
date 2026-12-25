import type { WorkflowGraph, WorkflowStep } from '../../shared/types.ts'
import { eachStep, emailSteps, titleOfStep } from '../../shared/workflows.ts'

/** Emails, texts and tasks have a section of their own in the stats, and there is nothing to say about the others. */
export const NOT_LISTED = ['send_email', 'send_sms', 'create_task', 'wait', 'go_to', 'end']
/** "Call [first name] about the demo", for a title that is filled in for each person. */
const plain = (text: string) => text.replace(/\{\{\s*([^{}|]*?)\s*(?:\|[^{}]*)?\}\}/g, (_, path: string) => `[${path.split('.').at(-1)!.replaceAll('_', ' ')}]`).trim()
/** The steps of an automation by the section they are counted in, in reading order, with the names they have there. */
export function sections(graph: WorkflowGraph) {
  const steps: WorkflowStep[] = [], emails = emailSteps(graph), label = (s: WorkflowStep) => titleOfStep(s, emails), task = (s: WorkflowStep) => s.name || plain(String(s.config.title ?? '')) || label(s)
  const of = (which: (s: WorkflowStep) => boolean, nameOf: (s: WorkflowStep, i: number) => string) => steps.filter(which).map((step, i) => ({ step, name: nameOf(step, i) }))
  eachStep(graph.steps, s => { steps.push(s) })
  return {
    emails, texts: of(s => s.type === 'send_sms', (s, i) => s.name || `Text ${i + 1}`),
    calls: of(s => s.type === 'create_task' && s.config.type === 'call', task), tasks: of(s => s.type === 'create_task' && s.config.type !== 'call', task), other: of(s => !NOT_LISTED.includes(s.type), label),
  }
}
