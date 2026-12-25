// Set as Worker secrets, never in wrangler.jsonc. VISITOR_SECRET keys the daily fingerprint of a visitor; CHECK_KEY lets the daily check in; ALERT_URL turns alerts on.
interface Secrets { VISITOR_SECRET: string; CHECK_KEY: string; ALERT_URL?: string }
interface Env extends Secrets {}
declare namespace Cloudflare { interface Env extends Secrets {} }
