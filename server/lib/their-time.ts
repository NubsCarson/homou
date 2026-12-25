import { TZDate } from '@date-fns/tz'
import parsePhoneNumber from 'libphonenumber-js'
import { getAccount } from './settings.ts'

/** What time it is for somebody, so nobody is called or texted by the hundreds at night. Calls and texts to many go out from 8 in the morning to 9 in the evening there. */
const FROM = 8, TO = 21

const codes = (zone: string, list: string) => list.split(' ').map(code => [code, zone] as const)
/** Area codes of the US, Canada and the Caribbean. One that lies in two time zones stands in both, and then it has to be fine in both. */
const AREAS = [
  ...codes('America/New_York', `203 475 860 959 202 771 302 239 305 321 324 352 386 407 448 561 645 656 689 727 728 754 772 786 813 850 863 904 941 954 229 404 470 478 678 706 762 770 912 943 260 317 463 574 765 812 930
    270 364 502 606 859 207 227 240 301 410 443 667 339 351 413 508 617 774 781 857 978 231 248 269 313 517 586 616 679 734 810 906 947 989 603 201 551 609 640 732 848 856 862 908 973
    212 315 329 332 347 363 516 518 585 607 624 631 646 680 716 718 838 845 914 917 929 934 465 252 336 472 704 743 828 910 919 980 984 216 220 234 283 326 330 380 419 436 440 513 567 614 740 937
    215 223 267 272 412 445 484 570 582 610 717 724 814 835 878 401 803 821 839 843 854 864 423 865 802 276 434 540 571 686 703 757 804 826 948 304 681 729
    226 249 289 343 365 382 416 437 519 548 613 647 683 705 742 753 807 905 942 263 354 367 418 438 450 468 514 579 581 819 873 867 273 242 649`.replace(/\s+/g, ' ')),
  ...codes('America/Chicago', `205 251 256 334 483 659 938 327 479 501 870 448 850 217 224 309 312 331 447 464 618 630 708 730 773 779 815 847 861 872 219 574 812 930 319 515 563 641 712 316 620 785 913 270 364 606 225 318 337 457 504 985 906
    218 320 507 612 651 763 924 952 228 471 601 662 769 235 314 417 557 573 636 660 816 975 308 402 531 701 405 539 572 580 918 605 423 615 629 729 731 901 931
    210 214 254 621 281 325 346 361 409 430 432 469 512 682 713 726 737 806 817 830 832 903 936 940 945 956 972 979 262 274 353 414 534 608 715 920 204 431 584 807`.replace(/\s+/g, ' ')),
  ...codes('America/Denver', '303 719 720 748 970 983 208 986 406 505 575 385 435 801 307 915 308 605 701 620 785 541 458 775 368 403 587 780 825 236 250 257 672 778'),
  ...codes('America/Phoenix', '480 520 602 623 928'), ...codes('America/Regina', '306 474 639'),
  ...codes('America/Los_Angeles', '209 213 279 310 323 341 350 357 369 408 415 424 442 510 530 559 562 619 626 628 650 657 661 669 707 714 738 747 760 764 805 818 820 831 837 840 858 909 916 925 949 951 702 725 775 208 986 458 503 541 971 206 253 360 425 509 564 236 250 257 604 672 778'),
  ...codes('America/Anchorage', '907'), ...codes('Pacific/Honolulu', '808'), ...codes('America/Whitehorse', '867'), ...codes('Pacific/Guam', '670 671'), ...codes('Pacific/Pago_Pago', '684'),
  ...codes('America/Halifax', '506 428 782 902 418 581 367 273 441'), ...codes('America/St_Johns', '709 879'), ...codes('America/Jamaica', '345 658 876'), ...codes('America/Puerto_Rico', '787 939 340 246 264 268 284 473 664 721 758 767 784 809 829 849 868 869'),
]
const AREA = Map.groupBy(AREAS, ([code]) => code)
/** Countries by their calling code. A wide one has its first and its last clock. */
const COUNTRY: Record<string, string[]> = {
  44: ['Europe/London'], 353: ['Europe/Dublin'], 351: ['Europe/Lisbon'], 33: ['Europe/Paris'], 49: ['Europe/Berlin'], 34: ['Europe/Madrid', 'Atlantic/Canary'], 39: ['Europe/Rome'], 31: ['Europe/Amsterdam'], 32: ['Europe/Brussels'], 41: ['Europe/Zurich'], 43: ['Europe/Vienna'], 45: ['Europe/Copenhagen'], 46: ['Europe/Stockholm'], 47: ['Europe/Oslo'], 48: ['Europe/Warsaw'], 358: ['Europe/Helsinki'], 30: ['Europe/Athens'],
  90: ['Europe/Istanbul'], 972: ['Asia/Jerusalem'], 971: ['Asia/Dubai'], 966: ['Asia/Riyadh'], 91: ['Asia/Kolkata'], 65: ['Asia/Singapore'], 852: ['Asia/Hong_Kong'], 86: ['Asia/Shanghai'], 81: ['Asia/Tokyo'], 82: ['Asia/Seoul'], 63: ['Asia/Manila'], 64: ['Pacific/Auckland'], 61: ['Australia/Sydney', 'Australia/Perth'], 27: ['Africa/Johannesburg'], 234: ['Africa/Lagos'], 254: ['Africa/Nairobi'],
  52: ['America/Mexico_City', 'America/Tijuana'], 55: ['America/Sao_Paulo', 'America/Manaus'], 54: ['America/Argentina/Buenos_Aires'], 56: ['America/Santiago'], 57: ['America/Bogota'], 51: ['America/Lima'],
}
const known = new Map<string, boolean>()
const isZone = (zone: string) => { if (!known.has(zone)) { let ok = true; try { new Intl.DateTimeFormat('en', { timeZone: zone }) } catch { ok = false } known.set(zone, ok) } return known.get(zone)! }

/** Their own time zone, or else the ones their number can be in, or else yours. */
export function zonesOf(timezone: string | null | undefined, phone: string | null | undefined): string[] {
  if (timezone && isZone(timezone)) return [timezone]
  const area = /^\+1(\d{3})/.exec(phone ?? '')?.[1], country = phone && !area ? parsePhoneNumber(phone)?.countryCallingCode : undefined
  return (area ? AREA.get(area)?.map(([, zone]) => zone) : country ? COUNTRY[country] : undefined) ?? [getAccount().timezone]
}
function opening(zone: string, at: number) {
  const there = new TZDate(at, zone), hour = there.getHours()
  return hour >= FROM && hour < TO ? at : new TZDate(there.getFullYear(), there.getMonth(), there.getDate() + (hour >= TO ? 1 : 0), FROM, zone).getTime()
}
/** The first moment from `at` on that is neither too early nor too late in all of these. */
export function opensAt(zones: string[], at: number): number {
  for (let now = at, tries = 0; tries < 10; tries++) { const next = Math.max(...zones.map(z => opening(z, now))); if (next <= now) return now; now = next }
  return at
}
/** For many people at once: there are only a few different clocks among thousands of them. */
export function openings(at: number) {
  const seen = new Map<string, number>()
  return (zones: string[]) => { const key = zones.join(); if (!seen.has(key)) seen.set(key, opensAt(zones, at)); return seen.get(key)! }
}
