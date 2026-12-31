// Read-only evidence for a specific PR revision or its recorded merge commit.
// An Actions artifact name alone never attests to an Apple signature or a launch.
const officialRepository = 'thinksyncs/a2acraft';
const officialRepositoryId = 1444541368;
const macWorkflow = '.github/workflows/notarized-macos.yml';
// Git blob IDs of reviewed verifier workflows. Unknown revisions still expose the
// run, release and ZIP as evidence, without interpreting their verification jobs.
const pagesWorkflow = '.github/workflows/film-pages.yml';
const reviewed = {
  // These release workflows pin the source and compare packaged API resources.
  [macWorkflow]: ['857e06c574febeb9b3200948fe0e841a75768870', 'b24f844d5d577a76ebf2a8476ba399774b80b76f', '6357653722be8991adda5582b5ec269acabcc943', '6b1bd949937edd938c19b0df3d2f067dd5428812',
    // The PR archive is separate from the signing input. Release checks are unchanged.
    '8aab307ed9871109c90b98937bfd40a303cb4d7d'],
  'scripts/package-macos-ci.py': ['dd0c3c4ed01be9d5a82af9347ad9e053baabd307'],
  'scripts/verify-macos-first-launch.sh': ['6944c5a0ab38ba7e865fe7c5e5db01dea77fcfe6', '99a25c2623665fa6ccca21565ae4e4c203c3fdea'],
  // This harness adds native Keychain checks to the existing first-launch journeys.
  'scripts/macos-first-launch': ['e0b1c760949e10ff636d9fe51ce43c2e28299666', 'dc00cdef7c2593071a61b99a6ee8becb53e2f6e6', '930409bb6f16afedeb98f2eafd52526969993dc5'],
  // These revisions retain the published first-reply check.
  [pagesWorkflow]: ['4e3bf8a111ed7fc684f2d524e876dcf0172bb16e', '57ff6e06724c96cc2ca3dc7ad86a2ff2f3f028ee', '5fbda767e1ba7a65acabb4ba851f0dff7c0160d5', 'd465d53b41f34282bc818abf20dbc659d73313d6',
    // Retain the UX evidence on every run of the same first-reply tests.
    '37368a1159774a44423a9e87235b6036fff2d44d'],
  // The current public check also downloads the archive and validates its digest.
  'site/try/test_published.py': ['58b98ecf04f4d6ad3087254ccbf7360cd16fe456', 'b0fbf684c1c78ae207938cb054b36b5d64beec9f'],
  'site/try/test_sample.py': [
    'c98eccd026eba936915c06121be9f6fbb065ab81', '95e2b57ab4a36ffb3909f0b6cf995e7276724474', '7ac0089ccab56712fdecad3c678bd41edd556229',
    // The video playback checks leave verify_revision and first_reply unchanged.
    '82a17999e6aa2c3a105cf840ee34885ab6c60cb7',
    // Moonlit Library adds book and chapter checks after the same first-reply verification.
    '88bdc521014f83fa5e4bf091e241bcff27796b60',
    // The live films retain the same revision check and first-reply journey.
    '45d695d1a36e043142a9f15a2d1d96060def7d59',
  ],
};
const shaPattern = /^[0-9a-f]{40}$/;
const digestPattern = /^sha256:([0-9a-f]{64})$/;
const validId = value => Number.isSafeInteger(value) && value > 0;
const validSlug = value => typeof value === 'string' && /^[\w-]+\/[\w.-]+$/.test(value) && !['.','..'].includes(value.split('/')[1]);
const text = value => typeof value === 'string' ? value.replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 240) : '';
const timestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;

function outcome(state) {
  if (['success', 'failure', 'running'].includes(state)) return state;
  if (['error', 'timed_out', 'action_required', 'startup_failure'].includes(state)) return 'failure';
  if (['in_progress', 'pending', 'queued', 'waiting', 'requested'].includes(state)) return 'running';
  return 'unknown';
}
function evidence(kind, status, sha, label, detail, url, at) {
  return {kind, status, sha, label: text(label), detail: text(detail), url, at: timestamp(at)};
}
function runStatus(run) { return outcome(run.status === 'completed' ? run.conclusion : run.status); }
function validRun(run, repository, sha) {
  return validId(run?.id) && run.head_sha === sha && run.repository?.full_name?.toLowerCase() === repository.toLowerCase();
}

const downloadStep = 'Download the public release ZIP and compare its digest';
const signatureStep = 'Verify the Developer ID Application signature of the downloaded app';
const notarizationStep = 'Validate the stapled ticket and Gatekeeper assessment';
const launchStep = 'Exercise first launch from the downloaded ZIP';

function publishedZipChecks(jobs, assets, run, base) {
  const result = [];
  for (const job of jobs) {
    const name = /^Published ZIP \/ (macos-(?:15|26)) \/ ([1-9]\d*) \/ ([0-9a-f]{64})$/.exec(job.name);
    if (!name || !validId(job.id) || job.run_id !== run.id || job.head_sha !== run.head_sha) continue;
    const asset = assets.find(item => item.id === Number(name[2]) && item.digest === 'sha256:' + name[3]);
    if (!asset) continue;
    const steps = Array.isArray(job.steps) ? job.steps : [];
    const source = `${base}/actions/runs/${run.id}/job/${job.id}`;
    const detail = `${asset.name} · ${name[1]} · ${asset.digest}`;
    for (const [kind, title] of [['download',downloadStep],['signature',signatureStep],['notarization',notarizationStep],['installation',launchStep]]) {
      if (kind === 'signature') {
        const adHoc = steps.find(step => step.name === 'Ad hoc signature detected on the downloaded app' && step.conclusion === 'failure');
        if (adHoc) {
          result.push(evidence('signature','failure',run.head_sha,`ad hoc · ${name[1]}`,detail,source,adHoc.completed_at));
          break;
        }
      }
      const step = steps.find(candidate => candidate.name === title);
      if (!step || step.conclusion === 'skipped') break;
      const status = runStatus(step);
      result.push(evidence(kind, status, run.head_sha, name[1], detail, source, step.completed_at || step.started_at));
      if (status !== 'success') break;
    }
  }
  return result;
}

/** read is an authenticated GET of a relative GitHub REST path. Each optional
 * source is independent so missing release access cannot hide an observed CI run. */
export async function readProjectDelivery({repository, headSha, mergeSha}, read, {now = Date.now()} = {}) {
  const observedAt = new Date(now).toISOString();
  const revisions = [...new Set([headSha, mergeSha].filter(sha => typeof sha === 'string' && shaPattern.test(sha)))];
  if (!validSlug(repository) || !revisions.length) throw Error('Invalid repository or revision');
  const api = `repos/${repository}/`, base = `https://github.com/${repository}`;
  const unavailable = new Set(), records = [];
  async function fetchPart(source, path) {
    try { return await read(api + path); }
    catch { unavailable.add(source); return null; }
  }
  async function deployments(sha) {
    const items = await fetchPart('deployment', `deployments?sha=${sha}&environment=github-pages&per_page=1`);
    if (!Array.isArray(items)) return;
    const deployment = items[0];
    if (!validId(deployment?.id) || deployment.sha !== sha || deployment.environment !== 'github-pages') return;
    const statuses = await fetchPart('deployment', `deployments/${deployment.id}/statuses?per_page=1`);
    if (!Array.isArray(statuses)) return;
    const status = statuses[0];
    records.push(evidence('deployment', outcome(status?.state), sha, 'github-pages', status?.description || status?.state || '',
      `${base}/deployments/github-pages`, status?.updated_at || deployment.created_at));
  }
  const [runLists, releases] = await Promise.all([
    Promise.all(revisions.map(async sha => {
      const response = await fetchPart('actions', `actions/runs?head_sha=${sha}&per_page=15`);
      if (response?.total_count > 15) unavailable.add('actions');
      return (Array.isArray(response?.workflow_runs) ? response.workflow_runs : []).filter(run => validRun(run, repository, sha));
    })),
    fetchPart('release','releases?per_page=5'),
    Promise.all(revisions.map(deployments)),
  ]);
  const runs = runLists.flat();
  for (const run of runs) records.push(evidence('actions', runStatus(run), run.head_sha, run.name,
    `${run.event} · ${run.status === 'completed' ? run.conclusion : run.status}`, `${base}/actions/runs/${run.id}`, run.updated_at));

  // Look up any release named by an exact-revision release run even when it is
  // older than the small recent-release window (target_commitish may be 'main').
  const candidates = Array.isArray(releases) ? releases.slice(0,5) : [];
  const tags = [...new Set(runs.filter(run => run.event === 'release').map(run => run.head_branch)
    .filter(tag => typeof tag === 'string' && tag.length > 0 && tag.length <= 240 && !['.','..'].includes(tag)))];
  const missingTags = tags.filter(tag => !candidates.some(release => release.tag_name === tag));
  const older = await Promise.all(missingTags.slice(0,3).map(tag => fetchPart('release',`releases/tags/${encodeURIComponent(tag)}`)));
  if (missingTags.length > 3) unavailable.add('release');
  const latest = candidates.some(item => !item.draft && !item.prerelease) ? await fetchPart('release','releases/latest') : null;
  let latestRelease = null;
  const verifiedAssets = new Map();
  const distinct = new Map([...candidates, ...older, latest].filter(Boolean).map(item => [item.id,item]));
  await Promise.all([...distinct.values()].map(async release => {
    const tag = release?.tag_name;
    if (!validId(release?.id) || release.draft || !timestamp(release.published_at) || !tag || ['.','..'].includes(tag)) return;
    const escaped = encodeURIComponent(tag);
    const ref = await fetchPart('release', `git/ref/tags/${escaped}`);
    if (ref?.ref !== `refs/tags/${tag}`) return;
    let object = ref.object;
    for (let level = 0; level < 3 && object?.type === 'tag' && shaPattern.test(object.sha); level++) {
      object = (await fetchPart('release',`git/tags/${object.sha}`))?.object;
    }
    if (object?.type !== 'commit' || !shaPattern.test(object.sha)) return;
    const sha = object.sha, releaseUrl = `${base}/releases/tag/${escaped}`;
    if (release.id === latest?.id) latestRelease = {tag:text(tag), sha, url:releaseUrl, at:timestamp(release.published_at)};
    if (!revisions.includes(sha)) return;
    records.push(evidence('release','success',sha,tag, release.prerelease ? 'prerelease' : 'release', releaseUrl,release.published_at));
    const assets = (Array.isArray(release.assets) ? release.assets : []).filter(asset => validId(asset?.id) && asset.state === 'uploaded' && asset.name);
    for (const asset of assets.slice(0,12)) {
      const download = `${base}/releases/download/${escaped}/${encodeURIComponent(asset.name)}`;
      const assetUrl = asset.browser_download_url === download ? download : releaseUrl;
      records.push(evidence('asset','success',sha,asset.name,[tag,asset.digest].filter(Boolean).join(' · '),assetUrl,asset.updated_at));
    }
    verifiedAssets.set(tag, {sha, assets: assets.filter(asset => digestPattern.test(asset.digest))});
  }));

  const official = repository.toLowerCase() === officialRepository;
  const sourceTrees = new Map();
  async function reviewedFiles(sha, paths) {
    if (!sourceTrees.has(sha)) sourceTrees.set(sha, fetchPart('verification',`git/trees/${sha}?recursive=1`));
    const tree = await sourceTrees.get(sha);
    return Array.isArray(tree?.tree) && paths.every(path =>
      tree.tree.some(entry => entry.path === path && reviewed[path]?.includes(entry.sha)));
  }
  const officialRun = run => official && run.repository.id === officialRepositoryId && run.head_repository?.id === officialRepositoryId && validId(run.run_attempt);
  const jobsFor = async run => {
    const response = await fetchPart('verification',`actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`);
    return Array.isArray(response?.jobs) ? response.jobs : [];
  };
  await Promise.all(runs.filter(run => run.path === pagesWorkflow).slice(0,3).map(async run => {
    const artifacts = await fetchPart('actions', `actions/runs/${run.id}/artifacts?per_page=20`);
    for (const item of Array.isArray(artifacts?.artifacts) ? artifacts.artifacts : []) {
      if (!validId(item?.id) || item.expired || item.workflow_run?.id !== run.id || item.workflow_run?.head_sha !== run.head_sha || !['visual-ux','published-visual-ux'].includes(item.name)) continue;
      // The artifact itself is available even when a test failed or was retried.
      records.push(evidence('ux', 'unknown', run.head_sha, item.name, `${run.name} · ${run.conclusion || run.status}`,`${base}/actions/runs/${run.id}/artifacts/${item.id}`, item.created_at));
    }
    if (!officialRun(run) || run.head_branch !== 'main' || !['push','workflow_dispatch'].includes(run.event)) return;
    if (!await reviewedFiles(run.head_sha,[pagesWorkflow,'site/try/test_published.py','site/try/test_sample.py'])) return;
    const job = (await jobsFor(run)).find(job => job.name === 'public-first-reply' && validId(job.id) && job.run_id === run.id && job.head_sha === run.head_sha);
    const step = job?.steps?.find(step => step.name === 'Read the first reply from the deployed revision');
    if (step && step.conclusion !== 'skipped') records.push(evidence('web-test',runStatus(step),run.head_sha,'JA / EN · 1280×800 / 390×844',
      'https://thinksyncs.github.io/a2acraft/', `${base}/actions/runs/${run.id}/job/${job.id}`, step.completed_at || step.started_at));
  }));
  await Promise.all(runs.filter(run => officialRun(run) && run.path === macWorkflow && ['release','workflow_dispatch'].includes(run.event)).slice(0,3).map(async run => {
    if (!await reviewedFiles(run.head_sha,[macWorkflow,'scripts/package-macos-ci.py'])) return;
    const jobs = await jobsFor(run);
    const candidate = jobs.find(job => job.name === 'notarize' && validId(job.id) && job.run_id === run.id && job.head_sha === run.head_sha);
    for (const [kind, title] of [['candidate-signature','Sign and verify the candidate app'],['candidate-notarization','Notarize, staple and validate the candidate ZIP']]) {
      const step = candidate?.steps?.find(step => step.name === title);
      if (!step || step.conclusion === 'skipped') break;
      records.push(evidence(kind,runStatus(step),run.head_sha,'macOS arm64',run.head_branch,
        `${base}/actions/runs/${run.id}/job/${candidate.id}`,step.completed_at || step.started_at));
      if (runStatus(step) !== 'success') break;
    }
    const matched = verifiedAssets.get(run.head_branch);
    if (run.event === 'release' && matched?.sha === run.head_sha && await reviewedFiles(run.head_sha,['scripts/verify-macos-first-launch.sh','scripts/macos-first-launch'])) {
      records.push(...publishedZipChecks(jobs, matched.assets, run, base));
    }
  }));
  records.sort((a,b) => (b.at || '').localeCompare(a.at || '') || a.kind.localeCompare(b.kind) || a.url.localeCompare(b.url));
  return {observedAt, evidence:records, latestRelease, unavailable:[...unavailable].sort()};
}
