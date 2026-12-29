export const emailWorker = (address: string) => `export default {
  async email(message, env) {
    const res = await fetch('${address}', {
      method: 'POST',
      headers: { 'Content-Type': 'message/rfc822', 'X-Homou-Webhook-Secret': env.HOMOU_WEBHOOK_SECRET },
      body: await new Response(message.raw).arrayBuffer(),
    }).catch(() => null)
    if (!res?.ok) await message.forward(env.YOUR_INBOX)
  },
}`
