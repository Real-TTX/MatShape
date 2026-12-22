/* MatShape – files of the model made from its meshes: STL (binary, every visible part in one file), OBJ and 3MF (one object per part, 3MF with names and colours), all in millimetres, and the
   small ZIP writer they need. No DOM: tested in Node (tests/js/step.test.mjs). */

function normalOf(p, i) {
  const ax = p[i + 3] - p[i], ay = p[i + 4] - p[i + 1], az = p[i + 5] - p[i + 2];
  const bx = p[i + 6] - p[i], by = p[i + 7] - p[i + 1], bz = p[i + 8] - p[i + 2];
  const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
  const l = Math.hypot(nx, ny, nz) || 1;
  return [nx / l, ny / l, nz / l];
}

/** Binary STL of the parts. */
export function toStl(parts, title = 'MatShape') {
  const triangles = parts.reduce((n, p) => n + p.mesh.triangles, 0);
  const buffer = new ArrayBuffer(84 + triangles * 50);
  const view = new DataView(buffer);
  // the header has 80 bytes, not 80 letters: the encoded text is cut, before a letter it would split
  const header = new TextEncoder().encode(`MatShape STL: ${title}`);
  let end = Math.min(80, header.length);
  while (end < header.length && (header[end] & 0xc0) === 0x80) end--;
  new Uint8Array(buffer, 0, 80).set(header.subarray(0, end));
  view.setUint32(80, triangles, true);
  let o = 84;
  for (const part of parts) {
    const p = part.mesh.positions;
    for (let t = 0; t < part.mesh.triangles; t++) {
      const i = t * 9;
      const n = normalOf(p, i);
      for (const v of n) { view.setFloat32(o, v, true); o += 4; }
      for (let k = 0; k < 9; k++) { view.setFloat32(o, p[i + k], true); o += 4; }
      view.setUint16(o, 0, true);
      o += 2;
    }
  }
  return new Blob([buffer], { type: 'model/stl' });
}

/** Triangles with corners of their own (9 numbers each) as points and triangles between them: { points (3 numbers each), index (3 per triangle) }. What stands at exactly the same place is one point. */
export function weld(positions) {
  const n = positions.length / 3, index = new Uint32Array(n), points = new Float32Array(n * 3), size = 2 ** Math.ceil(Math.log2(n * 2 + 1)), table = new Int32Array(size).fill(-1), at = new Float32Array(3), bits = new Int32Array(at.buffer);
  let count = 0;
  for (let i = 0; i < n; i++) {
    // (-0 is 0)
    for (let k = 0; k < 3; k++) at[k] = positions[i * 3 + k] + 0;
    let slot = Math.imul(bits[0], 73856093) ^ Math.imul(bits[1], 19349663) ^ Math.imul(bits[2], 83492791);
    for (slot = (slot ^ (slot >>> 15)) & (size - 1); table[slot] >= 0; slot = (slot + 1) & (size - 1)) { const o = table[slot] * 3; if (points[o] === at[0] && points[o + 1] === at[1] && points[o + 2] === at[2]) break; }
    if (table[slot] < 0) { points.set(at, count * 3); table[slot] = count++; }
    index[i] = table[slot];
  }
  return { points: points.slice(0, count * 3), index };
}

/** Wavefront OBJ: one object per part, shared vertices per part. */
export function toObj(parts, names) {
  const lines = ['# MatShape OBJ (millimetres)'];
  let base = 1;
  parts.forEach((part, i) => {
    lines.push(`o ${(names[i] || part.id).replace(/\s+/g, '_')}`);
    const { points: p, index: x } = weld(part.mesh.positions);
    for (let k = 0; k < p.length; k += 3) lines.push(`v ${p[k].toFixed(5)} ${p[k + 1].toFixed(5)} ${p[k + 2].toFixed(5)}`);
    for (let k = 0; k < x.length; k += 3) lines.push(`f ${x[k] + base} ${x[k + 1] + base} ${x[k + 2] + base}`);
    base += p.length / 3;
  });
  return new Blob([lines.join('\n') + '\n'], { type: 'text/plain' });
}

// ---- 3MF (the format of the 3D printers and slicers): one object per part, each with its colour (core spec, basematerials / displaycolor) --------------

const xml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = v => (Math.abs(v) < 1e-9 ? 0 : v).toFixed(5).replace(/\.?0+$/, '');

/** A 3MF file of the parts: names and colours as in the Part Studio, millimetres. */
export function toThreeMf(parts, names, title = 'MatShape') {
  const out = ['<?xml version="1.0" encoding="UTF-8"?>',
    '<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">',
    `<metadata name="Title">${xml(title)}</metadata>`, '<metadata name="Application">MatShape</metadata>', '<resources>', '<basematerials id="1">'];
  parts.forEach((part, i) => out.push(`<base name="${xml(names[i] || part.id)}" displaycolor="${xml((part.color || '#9fb3c8').toUpperCase())}FF"/>`));
  out.push('</basematerials>');
  parts.forEach((part, i) => {
    const { points: p, index: x } = weld(part.mesh.positions);
    out.push(`<object id="${i + 2}" type="model" name="${xml(names[i] || part.id)}" pid="1" pindex="${i}"><mesh><vertices>`);
    for (let k = 0; k < p.length; k += 3) out.push(`<vertex x="${num(p[k])}" y="${num(p[k + 1])}" z="${num(p[k + 2])}"/>`);
    out.push('</vertices><triangles>');
    for (let k = 0; k < x.length; k += 3) if (x[k] !== x[k + 1] && x[k + 1] !== x[k + 2] && x[k] !== x[k + 2]) out.push(`<triangle v1="${x[k]}" v2="${x[k + 1]}" v3="${x[k + 2]}"/>`);
    out.push('</triangles></mesh></object>');
  });
  out.push('</resources>', '<build>', ...parts.map((_, i) => `<item objectid="${i + 2}"/>`), '</build>', '</model>');
  const files = [
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'],
    ['3D/3dmodel.model', out.join('\n')],
  ];
  return new Blob([zip(files)], { type: 'model/3mf' });
}

// ---- a small ZIP writer (stored, no compression): enough for a 3MF package ---------------------------------------------------

const CRC = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; }
  return table;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** files: [[name, text or bytes]] -> the bytes of a ZIP archive. */
export function zip(files) {
  const enc = new TextEncoder();
  const entries = files.map(([name, text]) => ({ name: enc.encode(name), data: typeof text === 'string' ? enc.encode(text) : text }));
  let size = 22;
  for (const e of entries) { e.crc = crc32(e.data); size += 30 + e.name.length + e.data.length + 46 + e.name.length; }
  const buf = new Uint8Array(size), view = new DataView(buf.buffer);
  let o = 0;
  const local = [];
  for (const e of entries) {
    local.push(o);
    view.setUint32(o, 0x04034b50, true); view.setUint16(o + 4, 20, true); view.setUint16(o + 6, 0x0800, true); view.setUint16(o + 8, 0, true);
    view.setUint32(o + 10, 0, true); view.setUint32(o + 14, e.crc, true); view.setUint32(o + 18, e.data.length, true); view.setUint32(o + 22, e.data.length, true);
    view.setUint16(o + 26, e.name.length, true); view.setUint16(o + 28, 0, true);
    buf.set(e.name, o + 30); buf.set(e.data, o + 30 + e.name.length);
    o += 30 + e.name.length + e.data.length;
  }
  const start = o;
  entries.forEach((e, i) => {
    view.setUint32(o, 0x02014b50, true); view.setUint16(o + 4, 20, true); view.setUint16(o + 6, 20, true); view.setUint16(o + 8, 0x0800, true); view.setUint16(o + 10, 0, true);
    view.setUint32(o + 12, 0, true); view.setUint32(o + 16, e.crc, true); view.setUint32(o + 20, e.data.length, true); view.setUint32(o + 24, e.data.length, true);
    view.setUint16(o + 28, e.name.length, true); view.setUint16(o + 30, 0, true); view.setUint16(o + 32, 0, true); view.setUint16(o + 34, 0, true); view.setUint16(o + 36, 0, true);
    view.setUint32(o + 38, 0, true); view.setUint32(o + 42, local[i], true);
    buf.set(e.name, o + 46);
    o += 46 + e.name.length;
  });
  view.setUint32(o, 0x06054b50, true); view.setUint16(o + 8, entries.length, true); view.setUint16(o + 10, entries.length, true);
  view.setUint32(o + 12, o - start, true); view.setUint32(o + 16, start, true);
  return buf;
}
