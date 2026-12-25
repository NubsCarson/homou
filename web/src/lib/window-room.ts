/** The room the app window's own buttons take at the top left or right of the page, and `top` is the height of the row they are in (web/src/index.css). None in full screen and in a browser. */
export const windowRoom = (side: 'left' | 'right' | 'top') => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(`--room-${side}`)) || 0
