import path from "node:path";
import { readFile } from "node:fs/promises";

function observedPullLink(value, url, pr) {
  if (pr.url === value) return true;
  const stored = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d*)$/.exec(pr.url);
  if (!stored || !url.pathname.startsWith("/" + stored[1] + "/")) return false;
  if (value === pr.url + "/files") return true;
  return [pr.github, ...(Array.isArray(pr.githubHistory) ? pr.githubHistory : [])].some(snapshot => {
    if (!snapshot) return false;
    if (/^[a-f0-9]{40}$/i.test(snapshot.headSha) && value === pr.url + "/commits/" + snapshot.headSha) return true;
    return snapshot.delivery?.latestRelease?.url === value ||
      [snapshot.ci?.checks, snapshot.delivery?.evidence].some(items =>
        Array.isArray(items) && items.some(item => item?.url === value));
  });
}

export function isRegisteredProjectLink(value, artifacts, projects) {
  if (typeof value !== "string" || value.length > 8192) return false;
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (
    url.username ||
    url.password ||
    !(
      url.protocol === "https:" ||
      (url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    )
  )
    return false;
  return (
    (artifacts?.items || []).some(
      (item) =>
        ["preview", "tool"].includes(item.kind) && item.target === value,
    ) ||
    (url.protocol === "https:" &&
      url.origin === "https://github.com" &&
      (projects?.items || []).some((project) =>
        (project.pullRequests || []).some((pr) => observedPullLink(value, url, pr)),
      ))
  );
}
export async function registeredProjectLink(directory, url) {
  const load = async (name) => {
    try {
      return JSON.parse(await readFile(path.join(directory, name), "utf8"));
    } catch {
      return null;
    }
  };
  const [artifacts, projects] = await Promise.all([
    load("world-artifacts.json"),
    load("projects.json"),
  ]);
  return isRegisteredProjectLink(url, artifacts, projects);
}
