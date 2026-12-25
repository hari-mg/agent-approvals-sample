// Every limit is config. A missing or odd number stops the Worker with its name, rather than running without a limit.
export interface Config {
  site: string; budget: number; checkReserve: number; liveStart: number; taskNeurons: number; callsFirstRound: number; callsExtraRound: number; toolCalls: number; changesPerRound: number; maxRounds: number;
  maxOutputTokens: number; liveTasks: number; liveGivenBack: number; recordedTasks: number; ownChars: number; appCallsPerHour: number; appsPerDesk: number; signInsPerDay: number; signInsPerVisitor: number; rowsPerDay: number; rowsPerVisitor: number;
  deskHours: number; changeHours: number; quietMinutes: number; toolsVia: "mcp" | "direct";
}
export function configOf(env: object): Config {
  const e = env as Record<string, unknown>;
  const num = (name: string): number => { const v = Number(e[name]); if (e[name] === undefined || e[name] === "" || !Number.isFinite(v) || v < 0) throw new Error(`${name} is missing or not a number`); return v; };
  const site = String(e.SITE ?? "").replace(/\/$/, "");
  if (!/^https?:\/\/[^/]+$/.test(site)) throw new Error("SITE is missing: the address people open, such as https://example.com");
  return {
    site, checkReserve: num("CHECK_RESERVE_NEURONS"), budget: num("DEMO_DAILY_NEURONS") - num("CHECK_RESERVE_NEURONS"), liveStart: num("LIVE_START_NEURONS"), taskNeurons: num("TASK_NEURONS"),
    callsFirstRound: num("TASK_CALLS_FIRST_ROUND"), callsExtraRound: num("TASK_CALLS_EXTRA_ROUND"), toolCalls: num("TASK_TOOL_CALLS"), changesPerRound: num("TASK_CHANGES_PER_ROUND"), maxRounds: num("TASK_EXTRA_ROUNDS") + 1,
    maxOutputTokens: num("CALL_MAX_OUTPUT_TOKENS"), liveTasks: num("VISITOR_LIVE_TASKS"), liveGivenBack: num("VISITOR_LIVE_GIVEN_BACK"), recordedTasks: num("VISITOR_RECORDED_TASKS"), ownChars: num("OWN_TICKET_CHARS"), appCallsPerHour: num("APP_CALLS_PER_HOUR"), appsPerDesk: num("APPS_PER_DESK"),
    signInsPerDay: num("SIGN_INS_PER_DAY"), signInsPerVisitor: num("VISITOR_SIGN_INS"), rowsPerDay: num("DAILY_ROWS_WRITTEN"), rowsPerVisitor: num("VISITOR_ROWS_WRITTEN"), deskHours: num("DESK_HOURS"), changeHours: num("CHANGE_HOURS"), quietMinutes: num("QUIET_MINUTES"), toolsVia: e.TOOLS_VIA === "direct" ? "direct" : "mcp",
  };
}
