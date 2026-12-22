// Inspect the stored image headers. Catalogue fields, URL extensions and the
// browser's decoded (usually 8-bit RGB) surface cannot establish these facts.
const ascii = (bytes, start, length) => String.fromCharCode(...bytes.subarray(start, start + length));
const view = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

function iccDescription(bytes) {
  if (!bytes || bytes.length < 132 || ascii(bytes, 36, 4) !== 'acsp') return '';
  const data = view(bytes);
  const limit = data.getUint32(0);
  if (limit > bytes.length || limit < 132) return '';
  const count = data.getUint32(128);
  if (count > Math.floor((limit - 132) / 12)) return '';
  for (let index = 0; index < count; index++) {
    const tag = 132 + index * 12;
    if (ascii(bytes, tag, 4) !== 'desc') continue;
    const start = data.getUint32(tag + 4);
    const size = data.getUint32(tag + 8);
    if (size < 12 || start + size > limit) continue;
    const type = ascii(bytes, start, 4);
    const decode = (encoding, offset, length) => new TextDecoder(encoding).decode(
      bytes.subarray(offset, offset + length)).replace(/\0/g, '').trim();
    if (type === 'desc') {
      const length = data.getUint32(start + 8);
      if (length <= size - 12) return decode('windows-1252', start + 12, length);
    }
    if (type === 'mluc' && size >= 16) {
      const count = data.getUint32(start + 8);
      const stride = data.getUint32(start + 12);
      if (stride < 12 || count > Math.floor((size - 16) / stride)) continue;
      let first = '';
      for (let i = 0; i < count; i++) {
        const record = start + 16 + i * stride;
        const length = data.getUint32(record + 4);
        const offset = data.getUint32(record + 8);
        if (length % 2 || offset + length > size) continue;
        const description = decode('utf-16be', start + offset, length);
        if (ascii(bytes, record, 2) === 'en') return description;
        first ||= description;
      }
      return first;
    }
  }
  return '';
}

function applyIcc(spec, bytes) {
  if (!bytes) return;
  if (bytes.length < 132 || ascii(bytes, 36, 4) !== 'acsp' ||
      view(bytes).getUint32(0) > bytes.length || view(bytes).getUint32(0) < 132) {
    spec.iccProfile = 'Unreadable embedded ICC profile';
    return;
  }
  const description = iccDescription(bytes);
  spec.iccProfile = description || 'Embedded ICC profile';
  spec.colorSpace = description || 'ICC-defined';
}

function exifColorSpace(bytes) {
  if (!bytes || bytes.length < 8) return '';
  if (ascii(bytes, 0, 6) === 'Exif\0\0') bytes = bytes.subarray(6);
  if (bytes.length < 8) return '';
  const order = ascii(bytes, 0, 2);
  if (order !== 'II' && order !== 'MM') return '';
  const data = view(bytes);
  const little = order === 'II';
  if (data.getUint16(2, little) !== 42) return '';
  const readIfd = offset => {
    if (offset > bytes.length - 2) return [];
    const count = data.getUint16(offset, little);
    if (count > Math.floor((bytes.length - offset - 2) / 12)) return [];
    return Array.from({ length: count }, (_, index) => offset + 2 + 12 * index);
  };
  const exif = readIfd(data.getUint32(4, little)).find(offset =>
    data.getUint16(offset, little) === 0x8769 && data.getUint16(offset + 2, little) === 4 &&
    data.getUint32(offset + 4, little) === 1);
  if (exif === undefined) return '';
  const color = readIfd(data.getUint32(exif + 8, little)).find(offset =>
    data.getUint16(offset, little) === 0xa001 && data.getUint16(offset + 2, little) === 3 &&
    data.getUint32(offset + 4, little) === 1);
  if (color === undefined) return '';
  const declared = data.getUint16(color + 8, little);
  return declared === 1 ? 'sRGB (EXIF)' : declared === 65535 ? 'Uncalibrated (EXIF)' : '';
}

function jpeg(bytes) {
  const spec = { format: 'JPEG' };
  const data = view(bytes);
  const profiles = new Map();
  let profileCount = 0;
  let exif = '';
  // The precision and stored raster dimensions are in the start-of-frame marker.
  const frames = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
  for (let offset = 2; offset + 3 < bytes.length;) {
    if (bytes[offset++] !== 0xff) break;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === 0xda || marker === 0xd9) break;
    if (marker === 1 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 2 > bytes.length) break;
    const size = data.getUint16(offset);
    const start = offset + 2;
    const end = offset + size;
    if (size < 2 || end > bytes.length) break;
    if (frames.has(marker) && size >= 8) {
      spec.bitDepth = bytes[start];
      spec.height = data.getUint16(start + 1);
      spec.width = data.getUint16(start + 3);
    } else if (marker === 0xe2 && size >= 16 && ascii(bytes, start, 12) === 'ICC_PROFILE\0') {
      const sequence = bytes[start + 12];
      profileCount = bytes[start + 13];
      if (sequence && sequence <= profileCount) profiles.set(sequence, bytes.subarray(start + 14, end));
    } else if (marker === 0xe1) {
      exif ||= exifColorSpace(bytes.subarray(start, end));
    }
    offset = end;
  }
  if (profileCount && profiles.size === profileCount &&
      Array.from({ length: profileCount }, (_, index) => profiles.has(index + 1)).every(Boolean)) {
    const profile = new Uint8Array([...profiles.values()].reduce((sum, block) => sum + block.length, 0));
    let offset = 0;
    for (let i = 1; i <= profileCount; i++) {
      profile.set(profiles.get(i), offset);
      offset += profiles.get(i).length;
    }
    applyIcc(spec, profile);
  } else if (profileCount) {
    spec.iccProfile = 'Incomplete ICC profile';
  }
  spec.colorSpace ||= exif;
  return spec;
}

function webp(bytes) {
  const spec = { format: 'WebP', bitDepth: 8 };
  const data = view(bytes);
  const end = data.getUint32(4, true) + 8;
  if (end > bytes.length) throw new Error('Incomplete WebP');
  for (let offset = 12; offset + 8 <= end;) {
    const kind = ascii(bytes, offset, 4);
    const size = data.getUint32(offset + 4, true);
    const start = offset + 8;
    if (start + size > end) throw new Error('Invalid WebP chunk');
    if (kind === 'VP8X' && size >= 10) {
      const u24 = position => bytes[position] + bytes[position + 1] * 256 + bytes[position + 2] * 65536;
      spec.width = u24(start + 4) + 1;
      spec.height = u24(start + 7) + 1;
    } else if (!spec.width && kind === 'VP8 ' && size >= 10 &&
        bytes[start + 3] === 0x9d && bytes[start + 4] === 1 && bytes[start + 5] === 0x2a) {
      spec.width = data.getUint16(start + 6, true) & 0x3fff;
      spec.height = data.getUint16(start + 8, true) & 0x3fff;
    } else if (!spec.width && kind === 'VP8L' && size >= 5 && bytes[start] === 0x2f) {
      const dimensions = data.getUint32(start + 1, true);
      spec.width = (dimensions & 0x3fff) + 1;
      spec.height = ((dimensions >>> 14) & 0x3fff) + 1;
    } else if (kind === 'ICCP' && size && !spec.iccProfile) {
      applyIcc(spec, bytes.subarray(start, start + size));
    }
    offset = start + size + size % 2;
  }
  // The WebP specification defines sRGB as the default in the absence of ICC.
  if (!spec.iccProfile) spec.colorSpace = 'sRGB (WebP default)';
  return spec;
}

function cicpDescription(primaries, transfer, matrix) {
  if (primaries === 1 && transfer === 13) return 'sRGB';
  const gamut = ({ 1: 'BT.709', 9: 'BT.2020', 11: 'DCI-P3', 12: 'Display P3 primaries' })[primaries];
  const curve = ({ 1: 'BT.709', 8: 'Linear', 13: 'sRGB', 16: 'PQ (HDR)', 18: 'HLG (HDR)' })[transfer];
  if (primaries === 2 && transfer === 2 && matrix === 2) return '';
  return `${gamut || `Primaries ${primaries}`} / ${curve || `Transfer ${transfer}`} (CICP)`;
}

async function png(bytes) {
  const spec = { format: 'PNG' };
  const data = view(bytes);
  let cicp;
  let srgb = false;
  let gamma;
  let chromaticities = false;
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const size = data.getUint32(offset);
    const kind = ascii(bytes, offset + 4, 4);
    const start = offset + 8;
    if (start + size + 4 > bytes.length) throw new Error('Invalid PNG chunk');
    if (kind === 'IHDR' && size === 13) {
      spec.width = data.getUint32(start);
      spec.height = data.getUint32(start + 4);
      spec.bitDepth = bytes[start + 8];
      if (bytes[start + 9] === 3) spec.depthUnit = 'bits per palette index';
    } else if (kind === 'sRGB' && size === 1) {
      srgb = true;
    } else if (kind === 'cICP' && size === 4) {
      cicp = cicpDescription(bytes[start], bytes[start + 1], bytes[start + 2]);
    } else if (kind === 'gAMA' && size === 4) {
      gamma = data.getUint32(start) / 100000;
    } else if (kind === 'cHRM' && size === 32) {
      chromaticities = true;
    } else if (kind === 'iCCP' && size) {
      const chunk = bytes.subarray(start, start + size);
      const separator = chunk.indexOf(0);
      if (separator > 0 && separator < 80 && chunk[separator + 1] === 0) {
        // ICC profiles are normally small. Bound decompression of malformed input.
        let reader;
        try {
          reader = new Blob([chunk.subarray(separator + 2)]).stream()
            .pipeThrough(new DecompressionStream('deflate')).getReader();
          const parts = [];
          let length = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            length += value.length;
            if (length > 16 * 1024 * 1024) throw new Error('ICC profile is too large');
            parts.push(value);
          }
          applyIcc(spec, new Uint8Array(await new Blob(parts).arrayBuffer()));
        } catch {
          spec.iccProfile = 'Unreadable embedded ICC profile';
        } finally { await reader?.cancel().catch(() => {}); }
      }
    } else if (kind === 'IEND') break;
    offset = start + size + 4;
  }
  const calibration = [chromaticities ? 'PNG chromaticities' : '', gamma > 0 ? `PNG gamma ${gamma}` : '']
    .filter(Boolean).join(', ');
  spec.colorSpace = cicp || spec.colorSpace || (srgb ? 'sRGB' : calibration);
  return spec;
}

function* boxes(bytes, start = 0, end = bytes.length) {
  const data = view(bytes);
  for (let offset = start; offset + 8 <= end;) {
    const type = ascii(bytes, offset + 4, 4);
    let size = data.getUint32(offset);
    let header = 8;
    if (size === 1) {
      if (offset + 16 > end) break;
      size = Number(data.getBigUint64(offset + 8));
      header = 16;
    } else if (size === 0) size = end - offset;
    if (!Number.isSafeInteger(size) || size < header || offset + size > end) break;
    yield { type, start: offset + header, end: offset + size };
    offset += size;
  }
}

function avif(bytes) {
  const spec = { format: 'AVIF' };
  const data = view(bytes);
  const meta = [...boxes(bytes)].find(box => box.type === 'meta');
  if (!meta || meta.end - meta.start < 4) return spec;
  const children = [...boxes(bytes, meta.start + 4, meta.end)];
  const pitm = children.find(box => box.type === 'pitm');
  const iprp = children.find(box => box.type === 'iprp');
  if (!pitm || pitm.end - pitm.start < 6 || !iprp) return spec;
  const wideId = bytes[pitm.start] !== 0;
  if (wideId && pitm.end - pitm.start < 8) return spec;
  const primary = wideId ? data.getUint32(pitm.start + 4) : data.getUint16(pitm.start + 4);
  const groups = [...boxes(bytes, iprp.start, iprp.end)];
  const ipco = groups.find(box => box.type === 'ipco');
  if (!ipco) return spec;
  const properties = [...boxes(bytes, ipco.start, ipco.end)];
  const selected = [];
  // Property indexes belong to a particular image item. In HDR/alpha AVIFs,
  // an auxiliary item's ispe, pixi and colr can differ from the primary image.
  for (const ipma of groups.filter(box => box.type === 'ipma')) {
    if (ipma.end - ipma.start < 8) continue;
    const idBytes = bytes[ipma.start] === 0 ? 2 : 4;
    const associationBytes = bytes[ipma.start + 3] & 1 ? 2 : 1;
    const count = data.getUint32(ipma.start + 4);
    let offset = ipma.start + 8;
    for (let i = 0; i < count && offset + idBytes + 1 <= ipma.end; i++) {
      const id = idBytes === 2 ? data.getUint16(offset) : data.getUint32(offset);
      offset += idBytes;
      const associations = bytes[offset++];
      if (offset + associations * associationBytes > ipma.end) break;
      for (let j = 0; j < associations; j++) {
        const index = associationBytes === 2 ? data.getUint16(offset) & 0x7fff : bytes[offset] & 0x7f;
        offset += associationBytes;
        if (id === primary && properties[index - 1]) selected.push(properties[index - 1]);
      }
    }
  }
  let cicp;
  let codedDepth;
  for (const { type, start, end } of selected) {
    const size = end - start;
    if (type === 'ispe' && size >= 12) {
      spec.width = data.getUint32(start + 4);
      spec.height = data.getUint32(start + 8);
    } else if (type === 'pixi' && size >= 6) {
      const count = bytes[start + 4];
      if (count > 0 && count <= size - 5) {
        const depths = [...new Set(bytes.subarray(start + 5, start + 5 + count))];
        spec.bitDepth = depths.length === 1 ? depths[0] : depths.join('/');
      }
    } else if (type === 'av1C' && size >= 4) {
      codedDepth = bytes[start + 2] & 0x40 ? (bytes[start + 2] & 0x20 ? 12 : 10) : 8;
    } else if (type === 'colr' && size >= 4) {
      const kind = ascii(bytes, start, 4);
      if (kind === 'nclx' && size >= 11) {
        cicp = cicpDescription(data.getUint16(start + 4), data.getUint16(start + 6), data.getUint16(start + 8));
      } else if (kind === 'prof' || kind === 'rICC') {
        applyIcc(spec, bytes.subarray(start + 4, end));
      }
    }
  }
  spec.bitDepth ||= codedDepth;
  spec.colorSpace ||= cicp;
  return spec;
}

export async function inspectImageBytes(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  let spec;
  if (bytes[0] === 0xff && bytes[1] === 0xd8) spec = jpeg(bytes);
  else if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') spec = webp(bytes);
  else if (bytes.length >= 8 && bytes[0] === 137 && ascii(bytes, 1, 7) === 'PNG\r\n\x1a\n') spec = await png(bytes);
  else if (bytes.length >= 16 && ascii(bytes, 4, 4) === 'ftyp') {
    const header = [...boxes(bytes)].find(box => box.type === 'ftyp');
    if (header && (ascii(bytes, header.start, 4) === 'avif' ||
        Array.from({ length: Math.floor((header.end - header.start - 8) / 4) },
          (_, i) => ascii(bytes, header.start + 8 + i * 4, 4)).includes('avif'))) spec = avif(bytes);
  } else if (bytes.length >= 13 && ['GIF87a', 'GIF89a'].includes(ascii(bytes, 0, 6))) {
    const data = view(bytes);
    spec = { format: 'GIF', width: data.getUint16(6, true), height: data.getUint16(8, true),
      bitDepth: 8, depthUnit: 'bits per palette colour sample' };
  }
  if (!spec || !Number.isInteger(spec.width) || !Number.isInteger(spec.height) ||
      spec.width <= 0 || spec.height <= 0) throw new Error('Image specifications unavailable');
  let a = spec.width;
  let b = spec.height;
  while (b) [a, b] = [b, a % b];
  return { ...spec, aspectRatio: `${spec.width / a}:${spec.height / a}` };
}
