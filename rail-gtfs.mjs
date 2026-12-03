import { crc32, inflateRawSync } from "node:zlib";

// The operator publishes a small, single-disk ZIP using stored or deflated entries.
const MAX_ARCHIVE_BYTES = 8 * 1024 * 1024;
const MAX_TABLE_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
const MAX_ENTRIES = 128;
const TABLE_NAMES = new Set([
  "agency.txt", "calendar.txt", "calendar_dates.txt", "feed_info.txt",
  "routes.txt", "stop_times.txt", "stops.txt", "translations.txt", "trips.txt"
]);
const utf8 = new TextDecoder("utf-8", { fatal: true });

function checkZip(condition) {
  if (!condition) throw new Error("Invalid or oversized GTFS ZIP");
}

function directoryEnd(zip) {
  const first = Math.max(0, zip.length - 22 - 0xffff);
  for (let i = zip.length - 22; i >= first; i--) {
    if (zip.readUInt32LE(i) === 0x06054b50 && i + 22 + zip.readUInt16LE(i + 20) === zip.length) return i;
  }
  throw new Error("Missing GTFS ZIP directory");
}

export function readGtfsArchive(bytes) {
  const size = bytes?.byteLength;
  checkZip(Number.isSafeInteger(size) && size >= 22 && size <= MAX_ARCHIVE_BYTES);
  const zip = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer ?? bytes, bytes.byteOffset ?? 0, size);
  const end = directoryEnd(zip);
  const count = zip.readUInt16LE(end + 10);
  const start = zip.readUInt32LE(end + 16);
  checkZip(zip.readUInt32LE(end + 4) === 0 && zip.readUInt16LE(end + 8) === count);
  checkZip(count > 0 && count <= MAX_ENTRIES && start + zip.readUInt32LE(end + 12) === end);

  const tables = new Map();
  let total = 0;
  let cursor = start;
  for (let index = 0; index < count; index++) {
    checkZip(cursor + 46 <= end && zip.readUInt32LE(cursor) === 0x02014b50);
    const flags = zip.readUInt16LE(cursor + 8);
    const method = zip.readUInt16LE(cursor + 10);
    const checksum = zip.readUInt32LE(cursor + 16);
    const compressed = zip.readUInt32LE(cursor + 20);
    const expanded = zip.readUInt32LE(cursor + 24);
    const nameLength = zip.readUInt16LE(cursor + 28);
    const nameStart = cursor + 46;
    const local = zip.readUInt32LE(cursor + 42);
    checkZip(zip.readUInt16LE(cursor + 34) === 0);
    cursor = nameStart + nameLength + zip.readUInt16LE(cursor + 30) + zip.readUInt16LE(cursor + 32);
    checkZip(cursor <= end);
    const nameBytes = zip.subarray(nameStart, nameStart + nameLength);
    const name = nameBytes.toString("utf8");
    if (!TABLE_NAMES.has(name)) continue;

    total += expanded;
    checkZip(!tables.has(name) && expanded <= MAX_TABLE_BYTES && total <= MAX_TOTAL_BYTES);
    checkZip((flags & 1) === 0 && (method === 0 || method === 8));
    checkZip(local + 30 <= start && zip.readUInt32LE(local) === 0x04034b50);
    checkZip(zip.readUInt16LE(local + 6) === flags && zip.readUInt16LE(local + 8) === method);
    checkZip(zip.readUInt16LE(local + 26) === nameLength);
    const dataStart = local + 30 + nameLength + zip.readUInt16LE(local + 28);
    checkZip(dataStart + compressed <= start && nameBytes.equals(zip.subarray(local + 30, local + 30 + nameLength)));
    const data = zip.subarray(dataStart, dataStart + compressed);
    const raw = method === 0 ? data : inflateRawSync(data, { maxOutputLength: Math.max(1, expanded) });
    checkZip(raw.length === expanded && crc32(raw) === checksum);
    tables.set(name, utf8.decode(raw));
  }
  checkZip(cursor === end && tables.size > 0);
  return tables;
}

function* csvRows(text) {
  const delimiters = /[,"\r\n]/g;
  let position = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  while (position < text.length) {
    const row = [];
    const rowStart = position;
    for (;;) {
      let value;
      if (text[position] === '"') {
        const start = ++position;
        for (;;) {
          position = text.indexOf('"', position);
          if (position < 0) throw new Error("Unclosed quoted GTFS field");
          if (text[position + 1] !== '"') break;
          position += 2;
        }
        value = text.slice(start, position++).replaceAll('""', '"');
      } else {
        const start = position;
        delimiters.lastIndex = start;
        position = delimiters.exec(text)?.index ?? text.length;
        value = text.slice(start, position);
      }
      row.push(value);
      if (row.length > 128) throw new Error("Too many GTFS CSV columns");
      if (text[position] !== ",") break;
      position++;
    }
    const blankLine = position === rowStart;
    if (position < text.length) {
      if (text[position] !== "\r" && text[position] !== "\n") throw new Error("Invalid GTFS field delimiter");
      if (text[position++] === "\r" && text[position] === "\n") position++;
    }
    if (!blankLine) yield row;
  }
}

export function* csvRecords(text) {
  if (typeof text !== "string" || text.length > MAX_TABLE_BYTES) throw new Error("Invalid GTFS table");
  let headers;
  for (const row of csvRows(text)) {
    if (!headers) {
      headers = row;
      if (headers.some(key => !key) || new Set(headers).size !== headers.length) throw new Error("Invalid GTFS headers");
      continue;
    }
    if (row.length !== headers.length) throw new Error("Invalid GTFS column count");
    yield Object.fromEntries(headers.map((key, index) => [key, row[index]]));
  }
}
