import path from "node:path";
import { readFile } from "node:fs/promises";

function observedPullLink(value, url, pr) {
  if (typeof pr?.url !== "string") return false;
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
    (Array.isArray(artifacts?.items) && artifacts.items.some(
      (item) =>
        ["preview", "tool"].includes(item?.kind) && item.target === value,
    )) ||
    (url.protocol === "https:" &&
      url.origin === "https://github.com" &&
      Array.isArray(projects?.items) && projects.items.some((project) =>
        Array.isArray(project?.pullRequests) && project.pullRequests.some((pr) => observedPullLink(value, url, pr)),
      ))
  );
}

export function isRegisteredHandoffLink(value, todos) {
  if (typeof value !== "string" || value.length > 8192 || todos?.version !== 1 || !Array.isArray(todos.items)) return false;
  let target;
  try { target = new URL(value); } catch { return false; }
  if (target.protocol !== "https:" || target.username || target.password || target.href !== value) return false;
  return todos.items.some(task => {
    if (task?.status !== "done" || !Array.isArray(task.runs)) return false;
    const run = task.runs.at(-1), documents = run?.handoff?.documents;
    if (run?.status !== "completed" || !Array.isArray(documents)) return false;
    return documents.some(doc => {
      if (!["verification", "releaseGuide"].includes(doc?.kind) || doc.status === "unavailable" || doc.sourceAccess === "denied") return false;
      if (![doc.title, doc.source, doc.version].every(field => typeof field === "string" && field.trim())) return false;
      const saved = doc.url;
      if (typeof saved !== "string" || saved.length > 2000 || !/^https:\/\//i.test(saved) || /[\\\u0000-\u001f\u007f]/.test(saved)) return false;
      // The renderer sends the browser's serialized href, including the slash on a bare hostname.
      try { return new URL(saved).href === value; } catch { return false; }
    });
  });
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
  return isRegisteredProjectLink(url, artifacts, projects) || isRegisteredHandoffLink(url, await load("todos.json"));
}
