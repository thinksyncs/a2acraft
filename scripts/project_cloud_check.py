"""Exercise the Cloud project flow and its provider CLI contract using local test processes."""
import hashlib
import json
import shutil
import sys
from pathlib import Path


REVISION = 'c' * 40
A2ACRAFT = 'https://github.com/thinksyncs/a2acraft'


def project_cloud_fixture(folder):
    fake_codex = Path(__file__).resolve().parents[1] / 'test' / 'fake-codex.mjs'
    codex = folder / 'test-cloud-codex'
    codex.write_text(f'''#!{sys.executable}
import os, sys, json
args=sys.argv[1:]
if args[0] == 'app-server': os.execv({shutil.which('node')!r}, [{shutil.which('node')!r}, {str(fake_codex)!r}, *args])
assert args[0] == 'cloud'
if args[1] == 'exec':
    assert args[2:] == ['--env', 'env_demo-1', '--branch', 'main', '-']
    body=sys.stdin.read()
    assert 'Check the village worker.' in body and {REVISION!r} in body
    print('https://chatgpt.com/codex/tasks/task-local-fixture')
elif args[1] == 'list':
    print(json.dumps({{'tasks':[{{'id':'task-older','environment_id':'env_demo-1','environment_label':'Demo'}}]}}))
elif args[1] == 'status':
    assert args[2:] == ['task-local-fixture']
    print('[READY] Check the worker')
elif args[1] == 'diff':
    assert args[2:] == ['task-local-fixture']
    print('diff --git a/cloud-result b/cloud-result')
else: sys.exit(2)
''', encoding='utf-8')
    codex.chmod(0o700)
    gh = folder / 'test-cloud-git-ref'
    gh.write_text(f'''#!{sys.executable}
import sys, json
args=sys.argv[1:]
assert args[:3] == ['api','--hostname','github.com']
if args[3] == 'repos/thinksyncs/a2acraft': print(json.dumps({{'branch':'main'}}))
elif args[3] == 'repos/example/needs-login':
    print('gh: HTTP 401: Bad credentials. Run gh auth login',file=sys.stderr)
    sys.exit(1)
elif args[3] == 'repos/thinksyncs/a2acraft/git/ref/heads/main': print(json.dumps({{'sha':{REVISION!r},'type':'commit'}}))
else: sys.exit(2)
''', encoding='utf-8')
    gh.chmod(0o700)
    return {'CODEX_BIN': str(codex), 'CHAT_UI_GH_BIN': str(gh)}


def check_project_cloud(page, origin, output):
    from playwright.sync_api import expect

    output.mkdir(parents=True, exist_ok=True)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.emulate_media(reduced_motion='reduce')
    # The optional live first-person map is independent of the task drawer.
    page.add_init_script("localStorage.setItem('chat-ui-project-camera-leader-inset', JSON.stringify({visible:false}))")
    connected = page.request.post(origin + '/api/connect', headers={'X-Chat-UI': '1'}, data={'allowCloud': True})
    assert connected.ok, connected.status
    page.goto(origin + '/?view=chat', wait_until='domcontentloaded')
    page.locator('#workspace-map-tab').click()
    page.locator('#project-world-access').click()
    page.get_by_role('button', name='＋ 新しい地区').click()
    name = page.locator('#project-name')
    goal = page.locator('#project-goal')
    sources = page.locator('#project-repository')
    environment = page.locator('#project-execution-environment')
    preset = page.get_by_role('button', name='A2ACraftのリポジトリを使う')
    preset.click()
    expect(name).to_have_value('A2ACraft')
    expect(goal).to_be_focused()
    expect(environment).to_have_value('local')
    expect(sources).to_have_value(A2ACRAFT)
    expect(preset).to_be_disabled()
    sources.fill(A2ACRAFT.upper() + '.git/')
    expect(preset).to_be_disabled()
    sources.fill('\n'.join('/fixture/' + str(i) for i in range(4)))
    expect(preset).to_be_disabled()
    name.fill('Cloudの村')
    goal.fill('Check the village worker.')
    environment.select_option('cloud')
    sources.fill('https://github.com/example/needs-login')
    preset.click()
    expect(name).to_have_value('Cloudの村')
    expect(goal).to_have_value('Check the village worker.')
    expect(environment).to_have_value('cloud')
    expect(sources).to_have_value('https://github.com/example/needs-login\n' + A2ACRAFT)
    assert not page.request.get(origin+'/api/state').json()['projects']['items']
    page.locator('#project-create button[type=submit]').click()
    box = page.locator('#project-detail .project-cloud')
    expect(box).to_be_visible()
    repo = box.get_by_role('combobox', name='リポジトリ', exact=True)
    expect(repo).to_have_value('r1')
    expect(box.get_by_role('link',name='ログイン手順')).to_have_attribute('href','https://cli.github.com/manual/gh_auth_login')
    expect(box.get_by_role('button', name='この環境に依頼を送る')).to_be_disabled()
    repo.select_option('r2')
    expect(box).to_contain_text('thinksyncs/a2acraft · main @ ' + REVISION)
    repo.select_option('r1')
    expect(box.get_by_role('button', name='この環境に依頼を送る')).to_be_disabled()
    repo.select_option('r2')
    expect(box).to_contain_text('thinksyncs/a2acraft · main @ ' + REVISION)
    box.get_by_role('button', name='最近使った環境').click()
    expect(box.locator('datalist option')).to_have_attribute('value','env_demo-1')
    box.get_by_label('このリポジトリに接続したCloud環境ID').fill('env_demo-1')
    box.get_by_role('button', name='この環境に依頼を送る').click()
    row = box.locator('[data-cloud-task]')
    expect(row.get_by_role('link',name='Cloudで開く')).to_have_attribute('href', 'https://chatgpt.com/codex/tasks/task-local-fixture')
    row.get_by_role('button',name='状態を更新').click()
    expect(row).to_contain_text('Cloud作業完了')
    row.get_by_role('button',name='差分を見る').click()
    expect(row.locator('pre')).to_contain_text('cloud-result')
    expect(row.get_by_role('button',name='この端末で差分を検証する')).to_be_visible()
    expect(row.get_by_role('button',name='検証済みの変更でPRを作成')).to_have_count(0)
    page.screenshot(path=output / 'cloud-task.png')
    project = page.request.get(origin+'/api/state').json()['projects']['items'][0]
    assert project['name'] == 'Cloudの村' and project['goal'] == 'Check the village worker.'
    assert project['repositories'][1]['source'] == A2ACRAFT + '.git'
    assert project['paused'] and project['cloudTasks'][0]['providerStatus']=='READY'
    assert project['cloudTasks'][0]['revision']==REVISION and not project['jobs'][0]['attempt']
    # The import suite exercises actual Git against a temporary remote. Here a local
    # receipt fixture verifies both user actions and the commit each button submits.
    state = page.request.get(origin+'/api/state').json()['projects']
    project = state['items'][0]
    task = project['cloudTasks'][0]
    patch_digest = hashlib.sha256(row.locator('pre').text_content().encode()).hexdigest()
    commit = '7' * 40
    approved = {'projectId': project['id'], 'taskId': task['id'], 'expectedDigest': patch_digest, 'expectedRevision': REVISION}
    operations = []
    def local_receipt(route):
        publish = route.request.url.endswith('publish-pr')
        assert route.request.post_data_json == (dict(approved, expectedCommit=commit) if publish else approved)
        operations.append('publish' if publish else 'verify')
        if publish:
            job = project['jobs'][-1]
            job['publishUrl'] = 'https://github.com/thinksyncs/a2acraft/pull/7'
            project['pullRequests'].append({'repoId':'r2','url':job['publishUrl'],'jobId':job['id']})
        else:
            job = {'id':'local-verify','kind':'cloud-verify','status':'done','commit':commit,'title':'Cloud差分の検証',
                   'dependencies':[], 'repoId':'r2','cloudImport':{'taskId':task['id'],'digest':patch_digest,'revision':REVISION}}
            project['jobs'].append(job)
        state['revision'] += 1
        route.fulfill(json={'projects':state,'project':project,'jobId':job['id']})
    page.route('**/api/projects/cloud/prepare-pr',local_receipt)
    page.route('**/api/projects/cloud/publish-pr',local_receipt)
    row.get_by_role('button',name='この端末で差分を検証する').click()
    publish = row.get_by_role('button',name='検証済みの変更でPRを作成')
    expect(publish).to_be_visible()
    expect(row).to_contain_text('thinksyncs/a2acraft · main · '+commit[:8])
    assert operations == ['verify']
    publish.click()
    expect(row.get_by_role('link',name='検証した変更のPR')).to_have_attribute('href','https://github.com/thinksyncs/a2acraft/pull/7')
    assert operations == ['verify','publish']
    assert not errors, errors
    print('Passed project creation for Codex Cloud, explicit published source, isolated CLI dispatch, status and diff')
