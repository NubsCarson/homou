import { sells } from '@shared/widget'

/** Below the choice of what a text is. Marked as a reminder, an offer would go to people who never agreed to those. */
export function OfferHint({ text, offer, onMark }: { text: string; offer: boolean; onMark: () => void }) {
  if (offer || !sells(text)) return null
  return <p className="text-[13px] text-pretty">This reads like an offer. <button type="button" className="text-brand underline-offset-4 hover:underline" onClick={onMark}>Mark it as one</button></p>
}
