// "A change is waiting": one message to an address of the client's choice, in the shape Slack's incoming webhooks take. Off in the demo (no ALERT_URL).
/** Never throws and never holds up the ticket: a lost alert loses no work, because the change still waits on the desk. */
export async function alertWaiting(url: string | undefined, a: { ticket: string; waiting: number; link: string }, send: typeof fetch = (...x) => fetch(...x)): Promise<boolean> {
  if (!url) return false;
  try {
    const r = await send(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: `${a.waiting} ${a.waiting === 1 ? "change is" : "changes are"} waiting for your approval on ticket ${a.ticket}: ${a.link}` }), signal: AbortSignal.timeout(5000) });
    if (!r.ok) console.error("alert not sent", r.status);
    return r.ok;
  } catch (e) { console.error("alert not sent", String(e).slice(0, 200)); return false; }
}
