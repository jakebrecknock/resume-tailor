// Store-only .zip files (no compression), built in the browser: Overleaf uploads and Word (.docx) files.
export function zipFiles(files, type) {
  const enc = new TextEncoder(), parts = [], central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name), data = f.bytes || enc.encode(f.text);
    let c = -1; for (const b of data) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1)); } const crc = (c ^ -1) >>> 0;
    const hdr = isCentral => { const b = new DataView(new ArrayBuffer(isCentral ? 46 : 30)); let o = 0; const u32 = v => { b.setUint32(o, v, true); o += 4; }, u16 = v => { b.setUint16(o, v, true); o += 2; };
      u32(isCentral ? 0x02014b50 : 0x04034b50); if (isCentral) u16(20); u16(20); u16(0x0800); u16(0); u16(0); u16(0x21); u32(crc); u32(data.length); u32(data.length); u16(name.length); u16(0);
      if (isCentral) { u16(0); u16(0); u16(0); u32(0); u32(offset); } return new Uint8Array(b.buffer); };
    const loc = hdr(false); parts.push(loc, name, data); central.push(hdr(true), name);
    offset += loc.length + name.length + data.length;
  }
  const cenLen = central.reduce((a, x) => a + x.length, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cenLen, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: type || "application/zip" });
}

