import AdmZip from 'adm-zip';

/**
 * Minimaler Parser für das binäre AndroidManifest.xml (AXML) einer APK.
 * Liest Paketname, Versionscode, Versionsname, minSdk und (falls als Klartext hinterlegt) das App-Label.
 */
export interface ApkInfo {
  packageName: string;
  versionCode: number;
  versionName: string;
  minSdk: number | null;
  label: string | null;
}

const RES_STRING_POOL = 0x0001;
const RES_XML_RESOURCE_MAP = 0x0180;
const RES_XML_START_ELEMENT = 0x0102;

const ATTR_IDS: Record<number, string> = {
  0x0101021b: 'versionCode',
  0x0101021c: 'versionName',
  0x0101020c: 'minSdkVersion',
  0x01010001: 'label',
};

function readStringPool(buf: Buffer, off: number): string[] {
  const headerSize = buf.readUInt16LE(off + 2);
  const count = buf.readUInt32LE(off + 8);
  const flags = buf.readUInt32LE(off + 16);
  const stringsStart = buf.readUInt32LE(off + 20);
  const utf8 = (flags & (1 << 8)) !== 0;
  const strings: string[] = [];
  for (let i = 0; i < count; i++) {
    let p = off + stringsStart + buf.readUInt32LE(off + headerSize + i * 4);
    if (utf8) {
      let n = buf[p++];
      if (n & 0x80) p++; // Zeichenanzahl (2 Byte) überspringen
      n = buf[p++];
      if (n & 0x80) n = ((n & 0x7f) << 8) | buf[p++];
      strings.push(buf.toString('utf8', p, p + n));
    } else {
      let n = buf.readUInt16LE(p); p += 2;
      if (n & 0x8000) { n = ((n & 0x7fff) << 16) | buf.readUInt16LE(p); p += 2; }
      strings.push(buf.toString('utf16le', p, p + n * 2));
    }
  }
  return strings;
}

export function parseManifest(buf: Buffer): ApkInfo {
  if (buf.readUInt16LE(0) !== 0x0003) throw new Error('Kein binäres AndroidManifest');
  let strings: string[] = [];
  let resMap: number[] = [];
  const info: ApkInfo = { packageName: '', versionCode: 0, versionName: '', minSdk: null, label: null };

  let off = buf.readUInt16LE(2);
  while (off + 8 <= buf.length) {
    const type = buf.readUInt16LE(off);
    const size = buf.readUInt32LE(off + 4);
    if (size === 0) break;
    if (type === RES_STRING_POOL) strings = readStringPool(buf, off);
    else if (type === RES_XML_RESOURCE_MAP) {
      const headerSize = buf.readUInt16LE(off + 2);
      resMap = [];
      for (let p = off + headerSize; p < off + size; p += 4) resMap.push(buf.readUInt32LE(p));
    } else if (type === RES_XML_START_ELEMENT) {
      const nameIdx = buf.readUInt32LE(off + 20);
      const element = strings[nameIdx];
      const attrStart = buf.readUInt16LE(off + 24);
      const attrSize = buf.readUInt16LE(off + 26);
      const attrCount = buf.readUInt16LE(off + 28);
      if (element === 'manifest' || element === 'uses-sdk' || element === 'application') {
        for (let i = 0; i < attrCount; i++) {
          const a = off + 16 + attrStart + i * attrSize;
          const an = buf.readUInt32LE(a + 4);
          const raw = buf.readUInt32LE(a + 8);
          const dataType = buf[a + 15];
          const data = buf.readUInt32LE(a + 16);
          const name = ATTR_IDS[resMap[an]] ?? strings[an];
          const str = raw !== 0xffffffff ? strings[raw] : dataType === 0x03 ? strings[data] : undefined;
          if (element === 'manifest' && name === 'package') info.packageName = str ?? '';
          else if (element === 'manifest' && name === 'versionCode') info.versionCode = data;
          else if (element === 'manifest' && name === 'versionName') info.versionName = str ?? String(data);
          else if (element === 'uses-sdk' && name === 'minSdkVersion') info.minSdk = str ? Number(str) : data;
          else if (element === 'application' && name === 'label' && str) info.label = str;
        }
      }
    }
    off += size;
  }
  if (!info.packageName) throw new Error('Paketname konnte nicht gelesen werden');
  return info;
}

export function parseApk(file: string): ApkInfo {
  const zip = new AdmZip(file);
  const entry = zip.getEntry('AndroidManifest.xml');
  if (!entry) throw new Error('Keine gültige APK (AndroidManifest.xml fehlt)');
  return parseManifest(entry.getData());
}
