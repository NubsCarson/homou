/** Put in front of the whole program by scripts/build-cloudflare.mjs: every plain `Date`, `Intl` and `fetch` in it is one of these. */
export { Date, Intl } from './date.ts'
export { fetch } from './outside.ts'
