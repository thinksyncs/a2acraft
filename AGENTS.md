# A2ACraft agent instructions

## Continuing an update

- Work in the current task when it already has the requested checkout. When dispatching from elsewhere, first look for an active or resumable task matching the repository, branch and objective. Continue it by ID. An environment name alone does not identify a task.
- If you cannot inspect task history, pause dispatch. Never submit a job to test access. If a submission might have succeeded, reconcile it with task history before retrying. Record the accepted task ID or URL so later requests can resume it.
- Reuse authorized sessions. Check access with a read-only operation on the intended service. A 401 or 403 applies to the route that returned it. Stop retries until the access conditions change. Check other existing authorized clients before requesting a login. Do not log out, pair devices, or copy credentials to troubleshoot.
- For an update to main, verify the repository, current branch, working tree and target commit first. Preserve local edits and commits. Fetch from the verified upstream and fast-forward a clean main checkout only when needed. Leave divergent or unrelated work intact.
- Before starting the app, check for an existing instance in this workspace. Reuse a matching instance. Do not interrupt a user's running app or start a duplicate to resolve an uncertain launch.

## Verifying the exchange diary

For diary or parent consultation changes, use the isolated server fixture and synthetic conversations. Run from the repository root with dependencies installed.

```sh
node --test test/resident-family-api.test.mjs test/resident-send-integration.test.mjs
```

Report the tested commit and observed results. Distinguish a repository update, a Cloud checkout, a running app and a published build. A passing fixture test does not verify a live provider or a deployment.
