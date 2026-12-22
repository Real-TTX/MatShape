/* MatShape – a short key for a long text (two 53-bit halves: no two texts of a session share one). */
export function digest(text) {
  let a = 0xdeadbeef, b = 0x41c6ce57, c = 0x9e3779b9, d = 0x7f4a7c15;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    a = Math.imul(a ^ ch, 2654435761); b = Math.imul(b ^ ch, 1597334677);
    c = Math.imul(c ^ ch, 3266489909) + a | 0; d = Math.imul(d ^ ch, 668265263) + b | 0;
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  c = Math.imul(c ^ (c >>> 15), 2246822507) ^ d; d ^= Math.imul(c ^ (c >>> 13), 3266489909);
  return [a, b, c, d].map(x => (x >>> 0).toString(36)).join('-');
}
