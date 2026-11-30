'use strict';

function libraryDownloadTarget(value) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Unrecognized file URL');
  const target = new URL(value, 'https://chatgpt.com');
  const internal = target.origin === 'https://chatgpt.com' &&
    /^\/backend-api\/(?:estuary\/content|files\/(?:download|[^/]+\/download))\/?$/.test(target.pathname);
  const storage = /(^|\.)(oaiusercontent\.com|blob\.core\.windows\.net)$/.test(target.hostname);
  if (target.protocol !== 'https:' || target.username || target.password || (!internal && !storage)) {
    throw new Error('Unrecognized file URL');
  }
  return target;
}

function buildLibraryZip(entries) {
  const encoder = new TextEncoder();
  const table = Uint32Array.from({length:256}, (_, value) => {
    for (let bit=0; bit<8; bit++) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
    return value;
  });
  const files = [], directory = [], names = new Set();
  let offset = 0, directorySize = 0;
  if (entries.length > 65535) throw new RangeError('ZIP entry limit');
  for (const {name, buffer} of entries) {
    const base = name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/^[. ]+|[. ]+$/g, '').slice(0,180) || 'file';
    let unique = base;
    for (let n=2; names.has(unique.toLowerCase()); n++) unique = n + '-' + base;
    names.add(unique.toLowerCase());
    const label = encoder.encode(unique);
    let crc = -1;
    for (const byte of buffer) crc = (crc >>> 8) ^ table[(crc ^ byte) & 255];
    crc ^= -1;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0,0x04034b50,true);
    local.setUint16(4,20,true);
    local.setUint16(6,2048,true);
    local.setUint16(12,33,true);
    local.setUint32(14,crc,true);
    local.setUint32(18,buffer.length,true);
    local.setUint32(22,buffer.length,true);
    local.setUint16(26,label.length,true);
    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0,0x02014b50,true);
    central.setUint16(4,20,true);
    new Uint8Array(central.buffer,6,26).set(new Uint8Array(local.buffer,4,26));
    central.setUint32(42,offset,true);
    files.push(local.buffer,label,buffer);
    directory.push(central.buffer,label);
    offset += 30 + label.length + buffer.length;
    directorySize += 46 + label.length;
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0,0x06054b50,true);
  end.setUint16(8,entries.length,true);
  end.setUint16(10,entries.length,true);
  end.setUint32(12,directorySize,true);
  end.setUint32(16,offset,true);
  return new Blob([...files,...directory,end.buffer],{type:'application/zip'});
}

