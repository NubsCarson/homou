import type { SVGProps } from 'react'
import { MARK, WORD } from '@shared/logo'
import { cn } from '@/lib/utils'

/** In a box of 20 pixels, as in the menu, the H of the word is as tall as the mark and begins where it begins: `UNIT` pixels are one step of the word. */
const UNIT = 17.5 / 710, LEFT = 2.5, TOP = 1.25, H = [-LEFT, -TOP, 20, 20].map(n => n / UNIT).join(' ')
type Drawing = Omit<SVGProps<SVGSVGElement>, 'children'>
const dot = ([cx, cy, r]: readonly [number, number, number]) => <circle cx={cx} cy={cy} r={r} className="fill-brand" />

/**
 * The logo, without anything behind it: the dot in the blue of the app, the rest in the colour of the text around it. `ofWord` draws it as the H of
 * the word, which `Letters` goes on with. Without its dot it is what the light of the opening lands in.
 */
export function Mark({ ofWord, bare, className, ...rest }: Drawing & { ofWord?: boolean; bare?: boolean }) {
  return <svg aria-hidden viewBox={ofWord ? H : '0 0 32 32'} fill="currentColor" className={cn('size-5 shrink-0', className)} {...rest}>{!bare && dot(ofWord ? WORD.dot : MARK.dot)}<path d={ofWord ? WORD.h : MARK.rest} /></svg>
}
/** The letters after the H, for right after a `Mark` in a row with a gap of 8 pixels. As large as text in Geist would be, so one can turn into the other. */
export function Letters() {
  return <span role="img" aria-label="Homou" data-letters className="block" style={{ fontSize: UNIT * 1000, marginTop: TOP, marginLeft: LEFT + WORD.start * UNIT - 28 }}><svg aria-hidden viewBox={`0 0 ${WORD.width - WORD.start} ${WORD.height}`} fill="currentColor" className="block" style={{ width: `${(WORD.width - WORD.start) / 1000}em`, height: `${WORD.height / 1000}em` }}><path d={WORD.letters} /></svg></span>
}
/** The whole word. Its height is that of the H. */
export function Wordmark({ className, ...rest }: Drawing) {
  return <svg role="img" aria-label="Homou" viewBox={`0 0 ${WORD.width} ${WORD.height}`} fill="currentColor" className={cn('h-4 shrink-0', className)} {...rest}>{dot(WORD.dot)}<path d={WORD.h} /><path transform={`translate(${WORD.start} 0)`} d={WORD.letters} /></svg>
}
