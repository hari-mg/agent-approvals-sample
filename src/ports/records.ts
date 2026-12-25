// The record store, as the tools and the approvals see it. The demo keeps it in D1; a client's own system goes behind the same interface.

/** Reads one desk's records: the shop's own data, with this desk's approved changes on top. */
export interface Records {
  value(kind: string, rec: string, field: string): string | null;
  shipped(kind: string, rec: string, field: string): string | null;
  changed(): ChangedRecord[];
}
export interface ChangedRecord { kind: string; rec: string; field: string; value: string; changeId: string }

/** One value a rule relied on. It is compared again, inside the database, at the moment of approval. */
export interface Check { kind: string; rec: string; field: string; shipped: string | null; expected: string | null }

/** The same reader, but it remembers every value it gave out, so a change's checks can't leave one out. */
export function tracked(records: Records): Records & { checks(): Check[] } {
  const seen = new Map<string, Check>();
  return {
    ...records,
    value(kind, rec, field) {
      const expected = records.value(kind, rec, field);
      seen.set(`${kind}/${rec}/${field}`, { kind, rec, field, shipped: records.shipped(kind, rec, field), expected });
      return expected;
    },
    checks: () => [...seen.values()],
  };
}
