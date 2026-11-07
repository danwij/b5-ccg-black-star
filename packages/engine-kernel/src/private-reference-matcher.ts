/** Preserve the protocol's exact/colon-adjacent reference policy with literal matching.
 * Each export owns its matcher; no private identifiers enter a persistent cache.
 */
export function privateReferenceMatcher(secrets:readonly string[]):(value:string)=>boolean {
  const unique=[...new Set(secrets.filter(Boolean))],exact=new Set(unique);
  const escaped=unique.map(secret=>secret.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")).join("|");
  const embedded=escaped?new RegExp(`(?:${escaped})(?=:)|:(?:${escaped})`):undefined;
  return value=>exact.has(value)||Boolean(embedded?.test(value));
}
