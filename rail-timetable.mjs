import {readGtfsArchive} from './rail-gtfs.mjs';
import {compileRailSchedule, railWindow} from './rail-schedule.mjs';

const feedUrl = 'https://api.gtfs-data.jp/v2/organizations/chitetsu/feeds/chitetsushinaidensha/files/feed.zip';
const sourceUrl = 'https://opendata.pref.toyama.jp/dataset/chitetsu_tram_gtfs';
const fileOrigin = 'https://prodgtfsdatareposharedinfrasta-filebucketcdfcd6de-1qqhtsxlwh6la.s3.amazonaws.com';
const maxBytes = 8 * 1024 * 1024;
const refreshInterval = 6 * 60 * 60 * 1000;

export async function downloadRailFeed(fetchImpl = fetch) {
  const options = {redirect:'manual', signal:AbortSignal.timeout(15000),
    headers:{Accept:'application/zip, application/octet-stream'}};
  let response = await fetchImpl(feedUrl, options);
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    const location = response.headers.get('location');
    await response.body?.cancel();
    const url = new URL(location || '', feedUrl);
    if (url.origin !== fileOrigin || url.username || url.password) throw Error('Unexpected rail feed location');
    response = await fetchImpl(url, options);
  }
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel();
    throw Error('Cannot read rail feed');
  }
  const parts = [];
  let length = 0;
  for await (const part of response.body) {
    length += part.byteLength;
    if (length > maxBytes) throw Error('Rail feed size limit exceeded');
    parts.push(part);
  }
  return Buffer.concat(parts, length);
}

export function createRailTimetable({loadBytes = downloadRailFeed, clock = Date.now} = {}) {
  let cached, refreshing;
  async function refresh() {
    try {
      const schedule = compileRailSchedule(readGtfsArchive(await loadBytes()));
      cached = {schedule, fetchedAt:clock()};
    } catch {
      // Upstream errors may contain the temporary signed download URL.
      throw Error('富山地方鉄道の時刻表を取得できませんでした。しばらくしてから再試行してください。');
    }
  }
  return async function snapshot() {
    if (!cached || clock() - cached.fetchedAt >= refreshInterval) {
      refreshing ??= refresh().finally(() => { refreshing = undefined; });
      await refreshing;
    }
    return {...railWindow(cached.schedule, clock()), fetchedAt:cached.fetchedAt,
      sourceName:'富山地方鉄道 市内電車', sourceUrl};
  };
}

export const railTimetable = createRailTimetable();
