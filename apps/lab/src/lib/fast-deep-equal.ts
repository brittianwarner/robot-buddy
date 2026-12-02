export default function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a && b && typeof a === "object" && typeof b === "object") {
    if ((a as object).constructor !== (b as object).constructor) return false;
    if (Array.isArray(a)) {
      if (!Array.isArray(b) || a.length !== b.length) return false;
      for (let i = a.length; i-- !== 0; ) {
        if (!equal(a[i], b[i])) return false;
      }
      return true;
    }
    const keys = Object.keys(a as Record<string, unknown>);
    if (keys.length !== Object.keys(b as Record<string, unknown>).length) return false;
    for (let i = keys.length; i-- !== 0; ) {
      const k = keys[i];
      if (
        !Object.prototype.hasOwnProperty.call(b, k) ||
        !equal((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])
      ) {
        return false;
      }
    }
    return true;
  }
  return a !== a && b !== b;
}
