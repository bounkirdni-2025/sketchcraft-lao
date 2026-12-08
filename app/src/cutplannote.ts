// The Cut plan's Total line (#356); a plain module so the test needs no browser.
/** After the Total, the materials it leaves out because they have no price: " (no price: Pine)", or "" (#356). */
export function unpricedNote(rows: { material: string; priced: boolean }[], noPrice: string): string {
  const names = rows.filter((r) => !r.priced).map((r) => r.material);
  return names.length ? ` (${noPrice}: ${names.join(", ")})` : "";
}
