import test from "node:test";
import assert from "node:assert/strict";
import { isRegisteredProjectLink } from "./project-links.mjs";

test("Desktop opens exact saved artifacts and project PRs without widening the login allowlist", () => {
  const artifacts = {
    items: [
      { kind: "preview", target: "http://127.0.0.1:5132/" },
      { kind: "tool", target: "https://example.com/my-tool" },
    ],
  };
  const projects = {
    items: [
      { pullRequests: [{ url: "https://github.com/owner/repo/pull/1" }] },
    ],
  };
  for (const url of [
    "http://127.0.0.1:5132/",
    "https://example.com/my-tool",
    "https://github.com/owner/repo/pull/1",
  ])
    assert(isRegisteredProjectLink(url, artifacts, projects));
  for (const url of [
    "http://127.0.0.1:5132/admin",
    "https://example.com/",
    "https://github.com/owner/repo/pull/2",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "http://169.254.169.254/",
  ])
    assert(!isRegisteredProjectLink(url, artifacts, projects));
  for (const target of [
    "javascript:alert(1)",
    "file:///etc/passwd",
    "https://user:secret@example.com/",
  ])
    assert(
      !isRegisteredProjectLink(
        target,
        { items: [{ kind: "preview", target }] },
        projects,
      ),
    );
});

test("saved check and release evidence open only for the matching repository", () => {
  const pr = "https://github.com/example/app/pull/9", run = "https://github.com/example/app/actions/runs/3";
  const sha = "a".repeat(40), other = "https://github.com/unrelated/repository/actions/runs/3";
  const project = {items:[{pullRequests:[{url:pr, github:{headSha:sha, ci:{checks:[{url:run},{url:other}]},
    delivery:{evidence:[{url:run+"/artifacts/4"}]}}}]}]};
  for (const url of [pr+"/files",pr+"/commits/"+sha,run,run+"/artifacts/4"])
    assert(isRegisteredProjectLink(url, {}, project));
  for (const url of [other,run+"/artifacts/5",pr+"/commits/"+"b".repeat(40),run.replace("github.com","github.com:8443")])
    assert(!isRegisteredProjectLink(url, {}, project));
});
