const NOUN = { sms: 'texts?|text messages?|sms|messages?', email: 'e-?mails?|newsletters?|messages?' }
const VERB = { sms: 'text|txt|message|contact', email: 'e-?mail|message|contact|write' }
const WORK = { sms: 'texting|txting|messaging', email: 'e-?mailing|messaging' }
const END = String.raw`(?=(?: (?:from you|again|any ?more|ever|now|please|pls|thanks|thank you|immediately|asap))*\s*(?:[.!?,;\n]|$))`
const LIST = String.raw`(?:from|off) (?:your|the|this|all) (?!wait|guest)(?:\w+ ){0,2}(?:lists?|database|system|records)`
const MINE = String.raw`(?:me|us|(?:my|this) (?:phone |cell |mobile )?(?:number|e-?mail(?: address)?|info(?:rmation)?))`

const sentences = (by: 'sms' | 'email') => new RegExp([
  String.raw`(?<!\b(?:i|we|they|i'll|we'll|i will|we will|did you|if you) )\b(?:stop|quit|end|cease)(?: calling and| with| sending)?(?: me| us)?(?: all| any| more| the| these| those| your| of)* (?:${NOUN[by]}|${WORK[by]})(?: me| us| this number)?${END}`,
  String.raw`\bstop sending (?:me|us)(?: stuff| things| this| these| that| anything)?${END}`,
  String.raw`(?:\b(?:i|we)(?:'m| am|'re| are)? |^)(?:no longer|do not|don't|dont|never) (?:want|wish|care|interested in)(?: to)?(?: get| getting| receive| receiving| any| more| further| these| those| your| such| of| the| all)* (?:${NOUN[by]})${END}`,
  String.raw`\b(?:do not|don't|dont|no longer) (?:want|wish) to hear from (?:you|your \w+)${END}`,
  String.raw`(?:^|[.!?,;] ?|please )no more (?:${NOUN[by]})${END}`,
  String.raw`(?<!\b(?:i|we|you|they) )\b(?:do not|don't|dont|never) (?:${VERB[by]})(?: me| us| (?:my|this) (?:number|address|e-?mail))?${END}`,
  String.raw`\b(?:remove|delete) ${MINE}(?: ${LIST})?${END}`,
  String.raw`(?<!\bif you[^.!?\n]{0,60})\b(?:be|get) (?:removed|taken|unsubscribed) ${LIST}`,
  String.raw`\b(?:unsubscribe (?:me|us)|opt (?:me|us) out|leave (?:me|us) alone|lose (?:my|this) number|cease and desist)\b`,
  String.raw`\b(?:(?:how do|how can|can|may) i|i(?:'d| would)? (?:like|want|wish) to|we(?:'d| would)? (?:like|want|wish) to) (?:unsubscribe|opt out)(?: of (?:this|these|those|all|it))?${END}`,
].join('|'), 'im')
const SENTENCES = { sms: sentences('sms'), email: sentences('email') }

const BEFORE = /^(?:(?:please|pls|plz|kindly|just|hey|hi|hello|ok|okay|no|but|and|so|sorry|wrong (?:number|person|address)|(?:can|could|would|will) you|bitte|por favor|s'il vous pla[iî]t)\s+)+/
const AFTER = /(?:\s+(?:please|pls|plz|now|asap|immediately|thanks|thank you|thx|bitte|danke|por favor|gracias|merci|grazie))+$/
const ALONE = /^(?:(?:stop ?)+|stopall|stop (?:it|this|everything)|unsubscribe|take (?:me|us) off|opt[ -]?out|stopp|abmelden|(?:me )?d[ée](?:sabonner|sinscrire)|dar(?:me)? de baja|no me escriban?(?: m[aá]s)?|cancellami|disiscrivimi|afmelden|uitschrijven|(?:me )?descadastrar)$/

const plain = (text: string) => text.replace(/[’‘]/g, "'").replace(/[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\uFE0F\u200D]/gu, '').replace(/[^\S\n]+/g, ' ').trim()

export const asksInASentence = (text: string, by: 'sms' | 'email') => SENTENCES[by].test(plain(text))
export function onlyAsksToStop(text: string) {
  const parts = plain(text).toLowerCase().split(/[.!?,;:\n]+/).map(p => p.trim()).filter(Boolean)
  return [parts[0], parts.at(-1)].some(p => !!p && ALONE.test(p.replace(BEFORE, '').replace(AFTER, '')))
}

const AGE = String.raw`(?:[1-9]|1[0-7])[ -]?(?:years?[ -]old|yrs?[ -]old|y\/?o)\b`
const ENDS = String.raw`(?= ?(?:[.!?,;\n]|$)| (?:and|or|so|but|please|pls|sorry|stop|not|who)\b)`
const CHILD = String.raw`(?:minor|child|kid|underage (?:person|child|kid|girl|boy)|${AGE}(?: (?:son|daughter|kid|child|boy|girl|student|nephew|niece|grandson|granddaughter))?)`
const PHONE = String.raw`(?:phone|cell(?: phone)?|mobile|number|e-?mail(?: address)?|inbox)`
const MINOR = new RegExp([
  String.raw`\b(?:i'm|im|i am) (?:only |just |actually |still )*(?:(?:(?:a )?(?:minor|underage|teenager|kid|child)|under 18)${ENDS}|(?:[89]|1[0-7])(?= ?(?:[.!,;\n]|$)| (?:and (?!an? |\d)|so|please|pls|sorry|stop)\b)|under 18 years|${AGE}|in (?:elementary|middle|high) school\b)`,
  String.raw`\b(?:a |an |my )${CHILD}(?:'s|s') ${PHONE}\b`,
  String.raw`\b${PHONE} (?:belongs to|is for|is used by) (?:a |an |my )?${CHILD}${ENDS}`,
  String.raw`\b(?:texting|calling|e-?mailing|messaging|contacting) (?:a |an |my )?${CHILD}${ENDS}`,
].join('|'), 'im')
export const saysMinor = (text: string) => MINOR.test(plain(text).slice(0, 5000))
