// Typed errors of the model interface.
export type Usage = { inputTokens: number; outputTokens: number };
/** Cloudflare switched the model off (HTTP 410 or error 5028). */
export class ModelGone extends Error { override name = "ModelGone"; }
/** The account's daily Neurons are used up. */
export class QuotaExceeded extends Error { override name = "QuotaExceeded"; }
/** The call ran out of time; it may still have been billed. `usage` is set only when known. */
export class Timeout extends Error { override name = "Timeout"; usage?: Usage; constructor(message: string, usage?: Usage) { super(message); this.usage = usage; } }
/** The reply can't be used. `usage` is what was billed for it, when known. */
export class BadOutput extends Error { override name = "BadOutput"; usage?: Usage; constructor(message: string, usage?: Usage) { super(message); this.usage = usage; } }
/** Thrown by a stub, so a test that fails for the right reason says so. */
export class NotBuilt extends Error { override name = "NotBuilt"; constructor(what: string) { super(`NOT BUILT: ${what}`); } }
