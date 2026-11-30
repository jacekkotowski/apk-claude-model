(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.SGZip = m;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const CRC_TABLE = (function () {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  const HAS_CS = typeof CompressionStream === 'function';
  const HAS_DS = typeof DecompressionStream === 'function';

  // Run bytes through a transform stream (reading while writing to avoid backpressure deadlock).
  async function pipeThrough(bytes, stream) {
    const writer = stream.writable.getWriter();
    writer.write(bytes).catch(function () {});
    writer.close().catch(function () {});
    const reader = stream.readable.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const r = await reader.read();
      if (r.done) break;
      chunks.push(r.value);
      total += r.value.length;
    }
    const out = new Uint8Array(total);
    let o = 0;
    for (const c of chunks) { out.set(c, o); o += c.length; }
    return out;
  }

  function dosDateTime(d) {
    const year = Math.max(1980, d.getFullYear());
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const date = ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    return { time: time & 0xFFFF, date: date & 0xFFFF };
  }

  async function writeZip(files) {
    const enc = new TextEncoder();
    const names = Object.keys(files);
    const { time, date } = dosDateTime(new Date());
    const parts = [];
    const central = [];
    let offset = 0;
    for (const name of names) {
      const v = files[name];
      const data = typeof v === 'string' ? enc.encode(v) : (v instanceof Uint8Array ? v : new Uint8Array(v));
      const nameBytes = enc.encode(name);
      const crc = crc32(data);
      let method = 0;
      let payload = data;
      if (HAS_CS && data.length > 0) {
        try {
          const d = await pipeThrough(data, new CompressionStream('deflate-raw'));
          if (d.length < data.length) { method = 8; payload = d; }
        } catch (e) { /* fall back to STORE */ }
      }
      if (payload.length > 0xFFFFFFFF || offset > 0xFFFFFFFF) throw new Error('zip too large (zip64 unsupported)');
      const lh = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true);
      lv.setUint16(8, method, true);
      lv.setUint16(10, time, true);
      lv.setUint16(12, date, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, payload.length, true);
      lv.setUint32(22, data.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      lh.set(nameBytes, 30);
      parts.push(lh, payload);

      const ch = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, method, true);
      cv.setUint16(12, time, true);
      cv.setUint16(14, date, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, payload.length, true);
      cv.setUint32(24, data.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      ch.set(nameBytes, 46);
      central.push(ch);
      offset += lh.length + payload.length;
    }
    if (names.length > 0xFFFF) throw new Error('too many files (zip64 unsupported)');
    let cdSize = 0;
    for (const c of central) cdSize += c.length;
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, names.length, true);
    ev.setUint16(10, names.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);
    return new Blob(parts.concat(central, [eocd]), { type: 'application/zip' });
  }

  async function readZip(input) {
    const buf = input instanceof Uint8Array ? input : new Uint8Array(input);
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    // locate end of central directory
    let eocd = -1;
    const minPos = Math.max(0, buf.length - 22 - 0xFFFF);
    for (let i = buf.length - 22; i >= minPos; i--) {
      if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Not a valid zip file (end of central directory not found)');
    const total = view.getUint16(eocd + 10, true);
    const cdSize = view.getUint32(eocd + 12, true);
    let p = view.getUint32(eocd + 16, true);
    if (total === 0xFFFF || p === 0xFFFFFFFF || cdSize === 0xFFFFFFFF) throw new Error('Zip64 archives are not supported');
    const dec = new TextDecoder('utf-8');
    const out = {};
    for (let n = 0; n < total; n++) {
      if (p + 46 > buf.length || view.getUint32(p, true) !== 0x02014b50) throw new Error('Corrupt zip central directory');
      const flags = view.getUint16(p + 8, true);
      const method = view.getUint16(p + 10, true);
      const crc = view.getUint32(p + 16, true);
      const csize = view.getUint32(p + 20, true);
      const usize = view.getUint32(p + 24, true);
      const nlen = view.getUint16(p + 28, true);
      const elen = view.getUint16(p + 30, true);
      const clen = view.getUint16(p + 32, true);
      const lho = view.getUint32(p + 42, true);
      let name = dec.decode(buf.subarray(p + 46, p + 46 + nlen));
      p += 46 + nlen + elen + clen;
      name = name.replace(/\\/g, '/');
      if (name.endsWith('/')) continue;
      if (flags & 1) throw new Error('Encrypted zip entries are not supported: ' + name);
      if (csize === 0xFFFFFFFF || usize === 0xFFFFFFFF) throw new Error('Zip64 entries are not supported: ' + name);
      if (lho + 30 > buf.length || view.getUint32(lho, true) !== 0x04034b50) throw new Error('Corrupt local header for ' + name);
      const start = lho + 30 + view.getUint16(lho + 26, true) + view.getUint16(lho + 28, true);
      if (start + csize > buf.length) throw new Error('Truncated zip entry: ' + name);
      const raw = buf.subarray(start, start + csize);
      let data;
      if (method === 0) {
        data = raw.slice();
      } else if (method === 8) {
        if (!HAS_DS) throw new Error('DecompressionStream is not available in this browser');
        data = csize === 0 ? new Uint8Array(0) : await pipeThrough(raw, new DecompressionStream('deflate-raw'));
      } else {
        throw new Error('Unsupported compression method ' + method + ': ' + name);
      }
      if (data.length !== usize) throw new Error('Size mismatch for ' + name);
      if (crc32(data) !== crc) throw new Error('CRC mismatch for ' + name);
      out[name] = data;
    }
    return out;
  }

  return { writeZip: writeZip, readZip: readZip, crc32: crc32 };
});
