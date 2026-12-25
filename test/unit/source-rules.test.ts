// Who may write a record, and who may decide, read from the source itself.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const files = (readdirSync("src", { recursive: true }) as string[]).filter((f) => f.endsWith(".ts")).map((f) => ({ f: f.replaceAll("\\", "/"), code: readFileSync(`src/${f}`, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "") }));
const using = (re: RegExp) => files.filter((x) => re.test(x.code)).map((x) => x.f).sort();

describe("the source", () => {
  it("writes business records in one place, reached only from the approvals module", () => {
    expect(using(/(INSERT( OR \w+)? INTO|UPDATE|REPLACE INTO) records\b/i)).toEqual(["adapters/d1-records.ts"]);
    expect(using(/\bwriteApproved\b/)).toEqual(["adapters/d1-records.ts", "shared/approvals.ts"]);
  });
  it("lets only approval channels decide", () => {
    for (const f of using(/\bdecide\s*\(|import[^;]*\bdecide\b/)) expect(f === "shared/approvals.ts" || f.startsWith("channels/"), f).toBe(true);
  });
  it("moves a change's state only in the approvals module", () => expect(using(/UPDATE changes\b/i)).toEqual(["shared/approvals.ts"]));
  it("deletes only when a desk has closed", () => expect(using(/DELETE FROM/i).filter((f) => f !== "desks.ts")).toEqual([]));
  it("holds no key, token or secret", () => expect(using(/sk-[a-z0-9]{8}|Bearer [A-Za-z0-9]{12}|-----BEGIN/)).toEqual([]));
});
