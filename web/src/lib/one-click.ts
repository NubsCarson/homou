/** What a button or a line in a menu that makes something new starts with. The one that sends off a form counts too, and others say so with `data-makes`. */
const MAKES = /^(add|book|build|buy|create|duplicate|import|make|new|save|start)\b/i
/**
 * A double click on something that makes a new record makes one, and not a second one as soon as the first is done. It goes by the words
 * on the button, so a new button needs nothing for it. Two clicks with a moment in between still count as two.
 */
export function oneEach(e: MouseEvent) {
  if (e.detail < 2 || !(e.target instanceof Element)) return
  const on = e.target.closest('button, a, [role=menuitem], [role=option]')
  if (!on || !(on.matches('[data-makes], [type=submit]') || MAKES.test((on.getAttribute('aria-label') ?? on.textContent ?? '').trim()))) return
  e.preventDefault()
  e.stopPropagation()
}
