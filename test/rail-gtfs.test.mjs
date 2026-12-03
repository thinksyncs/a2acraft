import assert from "node:assert/strict";
import test from "node:test";
import { crc32, deflateRawSync } from "node:zlib";
import { csvRecords, readGtfsArchive } from "../rail-gtfs.mjs";

function archive(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, content, method = 8] of entries) {
    const raw = Buffer.from(content);
    const data = method === 8 ? deflateRawSync(raw) : raw;
    const filename = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc32(raw), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(filename.length, 26);
    locals.push(local, filename, data);

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50);
    local.copy(entry, 8, 6, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, filename);
    offset += local.length + filename.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

test("reads stored and deflated timetable tables, ignoring unrelated paths", () => {
  const zip = archive([
    ["stops.txt", "\ufeffstop_id,stop_name\r\n1,富山駅\r\n"],
    ["calendar.txt", "service_id\na", 0],
    ["shapes.txt", "unused"],
    ["../stops.txt", "ignored"]
  ]);
  const tables = readGtfsArchive(new Uint8Array(zip));
  assert.deepEqual([...tables.keys()], ["stops.txt", "calendar.txt"]);
  assert.deepEqual([...csvRecords(tables.get("stops.txt"))], [{ stop_id: "1", stop_name: "富山駅" }]);
  assert.equal(tables.get("calendar.txt"), "service_id\na");
});

test("rejects duplicate timetable entries and inconsistent or oversized ZIP metadata", () => {
  assert.throws(() => readGtfsArchive(archive([["stops.txt", "1"], ["stops.txt", "2"]])));
  const original = archive([["stops.txt", "stop_id\n1234"]]);
  const centralOffset = original.readUInt32LE(original.length - 6);
  for (const [field, value] of [[16, 0], [20, 0xffffffff], [24, 0xffffffff], [24, 2], [42, centralOffset]]) {
    const damaged = Buffer.from(original);
    damaged.writeUInt32LE(value, centralOffset + field);
    assert.throws(() => readGtfsArchive(damaged));
  }
  assert.throws(() => readGtfsArchive(original.subarray(0, -1)));
  assert.throws(() => readGtfsArchive(new Uint8Array(8 * 1024 * 1024 + 1)));
});

test("reads escaped quotes, commas, multiline fields, empty fields, BOM, and blank lines", () => {
  const csv = '\ufeffid,name,note\r\n1,"富山,駅","改札""前""\r\n集合"\r\n\r\n2,終点,';
  assert.deepEqual([...csvRecords(csv)], [
    { id: "1", name: "富山,駅", note: '改札"前"\r\n集合' },
    { id: "2", name: "終点", note: "" }
  ]);
});

test("rejects incomplete and ambiguous CSV records", () => {
  for (const csv of ['id\n"open', 'id\nab"cd', 'id\n"abc"x', "id,name\n1", "id,id\n1,2"]) {
    assert.throws(() => [...csvRecords(csv)]);
  }
});
