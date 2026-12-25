/** Goes up when the script below changes. A phone that was set up with an older one gets this one as soon as it needs it. */
export const SCRIPT = 2
/** The variable with the settings a number has of its own. */
export const ownSettings = (number: string) => `LINE_${number.replace(/\D/g, '')}`
/**
 * The small script stored inside the owner's Twilio account, one for all numbers. It answers when a call comes in, even with this
 * computer off. Twilio only accepts requests it signed itself ("protected"). It holds no secrets: its settings are variables.
 */
export const VOICE_FUNCTION = `exports.handler = function (context, event, callback) {
  const twiml = new Twilio.twiml.VoiceResponse();
  const record = context.RECORD_CALLS === 'true' ? 'record-from-answer-dual' : 'do-not-record';
  const from = String(event.From || '');
  // The number that was called, and what is set for it alone.
  const line = String(event.line || event.To || '');
  let own = {};
  try { own = JSON.parse(context['LINE_' + line.replace(/\\D/g, '')] || '{}'); } catch (err) { /* The settings for all numbers do. */ }
  const takeMessage = function () {
    twiml.say(own.greeting || context.GREETING || 'Sorry we missed you. Please leave a message after the beep.');
    // The action is always set, because without it Twilio runs this address again and loops.
    twiml.record({ action: '/voice?step=done', maxLength: 119, timeout: 5, playBeep: true, transcribe: true });
  };

  if (event.step === 'done') {
    twiml.hangup();
  } else if (event.step === 'after') {
    // The browser stopped ringing. Nobody answered: take a message.
    if (event.DialCallStatus === 'completed' || event.DialCallStatus === 'answered') {
      twiml.hangup();
    } else {
      takeMessage();
    }
  } else if (from.startsWith('client:')) {
    // The CRM is calling somebody. US and Canada only, never emergency or 1-900 numbers.
    const to = String(event.To || '');
    const allowed = from === 'client:' + context.CRM_IDENTITY && /^\\+1[2-9]\\d{2}[2-9]\\d{6}$/.test(to) && !/^\\+1900/.test(to);
    // Twilio itself refuses a number that is not on the account.
    const callerId = /^\\+\\d{8,15}$/.test(String(event.CallFrom || '')) ? event.CallFrom : context.CRM_NUMBER;
    if (allowed) {
      twiml.dial({ callerId: callerId, answerOnBridge: true, record: record }).number(to);
    } else {
      twiml.say('That number cannot be called from the CRM.');
    }
  } else if (own.voicemail) {
    takeMessage();
  } else {
    // Somebody is calling in. Ring the CRM, which gets the call id so both sides log the same call.
    const client = twiml
      .dial({ timeout: Number(context.RING_SECONDS) || 20, answerOnBridge: true, record: record, action: '/voice?step=after&line=' + encodeURIComponent(line) })
      .client();
    client.identity(context.CRM_IDENTITY);
    client.parameter({ name: 'callSid', value: String(event.CallSid || '') });
    client.parameter({ name: 'line', value: line });
  }
  callback(null, twiml);
};
`
