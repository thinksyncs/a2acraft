"""Drive PR refresh and GitHub merge handoff controls with an isolated local provider."""
import json
from pathlib import Path
import sys
import time


PROJECT = 'pr-evidence-fixture'
REPOSITORY = 'example/demo'
NUMBER = 8
FIRST = 'a' * 40
SECOND = 'b' * 40


def project_pr_fixture(folder):
    """Seed a previously checked failed PR so automatic polling doesn't hide the action being tested."""
    now = int(time.time() * 1000)
    url = f'https://github.com/{REPOSITORY}/pull/{NUMBER}'
    pr = {'repoId': 'r1', 'url': url, 'createdAt': now,
          'github': {'number': NUMBER, 'headSha': FIRST, 'headRef': 'village/fixture/verify-r1',
                     'baseRef': 'main', 'state': 'open', 'stale': False, 'canMerge': False,
                     'attemptedAt': now, 'fetchedAt': now, 'ci': {'status': 'failure', 'checks': []}}}
    job = {'id': 'publish-r1', 'repoId': 'r1', 'kind': 'publish', 'title': 'PRの作成', 'status': 'done',
           'dependencies': [], 'url': url, 'answers': [], 'output': '検証用PR', 'completedAt': now}
    project = {'id': PROJECT, 'name': 'PR操作の検証', 'goal': '現在の変更だけをmainに反映する',
               'repositories': [{'id': 'r1', 'name': 'demo', 'github': REPOSITORY,
                                 'source': f'https://github.com/{REPOSITORY}.git', 'base': 'main'}],
               'jobs': [job], 'events': [], 'pullRequests': [pr], 'createdAt': now, 'updatedAt': now,
               'status': 'delivered', 'automatic': False, 'paused': False}
    (folder / 'projects.json').write_text(json.dumps({'version': 1, 'revision': 0, 'items': [project]}), encoding='utf-8')
    (folder / 'project-workspaces' / PROJECT).mkdir(parents=True)
    chat = {'id': 'district-operator', 'title': '作業状況', 'messages': [], 'status': 'completed'}
    world = {'version': 1, 'revision': 1, 'layoutVersion': 1, 'places': {}, 'visits': {},
             'links': {chat['id']: PROJECT}, 'journeys': {}}
    (folder / 'conversations.json').write_text(json.dumps([chat]), encoding='utf-8')
    (folder / 'world.json').write_text(json.dumps(world), encoding='utf-8')
    executable = folder / 'fixture-gh'
    executable.write_text(f'#!{sys.executable}\nimport runpy\nrunpy.run_path({str(Path(__file__).resolve())!r}, run_name="__main__")\n')
    executable.chmod(0o700)
    return {'CHAT_UI_GH_BIN': str(executable)}


def fake_github(args):
    """Only seeded read queries are available; direct merge writes fail the fixture."""
    assert args[:3] == ['api', '--hostname', 'github.com'], args[:3]
    args = args[3:]
    prefix = f'repos/{REPOSITORY}/'
    if args[0] == 'graphql':
        assert 'number=8' in args and 'owner=example' in args and 'repo=demo' in args
        check = {'name': 'native build', 'conclusion': 'SUCCESS', 'status': 'COMPLETED',
                 'detailsUrl': f'https://github.com/{REPOSITORY}/actions/runs/1'}
        pull = {'number': NUMBER, 'state': 'OPEN', 'isDraft': False,
                'headRefOid': SECOND, 'headRefName': 'village/fixture/verify-r1', 'baseRefName': 'main',
                'headRepository': {'nameWithOwner': REPOSITORY}, 'mergeStateStatus': 'CLEAN',
                'mergedAt': None, 'mergeCommit': None,
                'commits': {'nodes': [{'commit': {'oid': SECOND, 'statusCheckRollup': {'state': 'SUCCESS',
                           'contexts': {'nodes': [check], 'totalCount': 1}}}}]}}
        return {'data': {'repository': {'nameWithOwner': REPOSITORY, 'viewerPermission': 'WRITE', 'pullRequest': pull}}}
    if args[0] == '--method':
        raise AssertionError('application credentials must not issue direct pull request merges')
    assert len(args) == 1 and args[0].startswith(prefix), args
    return {'total_count': 0, 'workflow_runs': []} if '/actions/runs?' in args[0] else []


def check_project_pr(page, origin, output):
    from playwright.sync_api import expect

    output.mkdir(parents=True, exist_ok=True)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(origin + '/?desktop=1', wait_until='domcontentloaded')
    page.locator('#workspace-map-tab').click()
    page.locator('#project-world-access').click()
    page.locator('.project-directory summary').click()
    page.get_by_role('button', name='PR操作の検証', exact=True).click()
    card = page.locator('#project-detail .project-pull-request')
    expect(card).to_be_visible()
    merge = card.locator('[data-pr-action="merge"]')
    expect(card).to_contain_text('CI失敗')
    expect(merge).to_have_count(0)
    card.locator('[data-pr-action="refresh"]').click()
    expect(card.locator('code')).to_have_text(SECOND[:8])
    expect(card).to_contain_text('CI成功')
    details = card.locator('details')
    details.locator('summary').click()
    expect(details.locator('a')).to_contain_text('native build')
    expect(merge).to_have_count(0)
    expect(card).to_contain_text('GitHubのPR画面でマージ')
    page.screenshot(path=output / 'checked-head.png')

    route = origin + '/api/projects/pr/merge'
    target = {'id': PROJECT, 'repoId': 'r1', 'number': NUMBER, 'headSha': FIRST}
    headers = {'X-Chat-UI': '1'}
    # Neither an obsolete nor a current browser view can merge with application credentials.
    assert not page.request.post(route, data=target, headers=headers).ok
    assert not page.request.post(route, data={**target, 'headSha': SECOND}, headers=headers).ok
    state = page.request.get(origin + '/api/state').json()['projects']['items'][0]['pullRequests'][0]
    assert state['github']['state'] == 'open' and 'mergeAttempt' not in state
    assert state['githubHistory'][0]['ci']['status'] == 'failure'
    # A personal chat linked from the village hands the exact PR back to GitHub.
    assert page.request.post(origin + '/api/connect', headers=headers, data={'allowCloud': True}).ok
    page.goto(origin + '/?view=chat', wait_until='domcontentloaded')
    expect(page.locator('#mobile-chat')).to_have_value('district-operator')
    prompt = page.locator('#prompt')
    prompt.fill('マージして')
    expect(page.locator('#send-hint')).to_have_text(f'{REPOSITORY} #{NUMBER} · {SECOND[:8]} → main')
    with page.expect_response(lambda res: res.url.endswith('/api/projects/chat-command')) as command:
        prompt.press('Enter')
    assert command.value.ok
    stored = page.request.get(origin + '/api/state').json()['conversations'][0]['messages']
    expected = {'projectId': PROJECT, 'action': 'merge', 'repoId': 'r1', 'number': NUMBER,
                'headSha': SECOND, 'repository': REPOSITORY, 'base': 'main'}
    assert len(stored) == 2 and stored[0]['projectInstruction'] == expected
    assert stored[1]['projectInstruction'] == stored[0]['projectInstruction']
    assert SECOND in stored[1]['text'] and f'https://github.com/{REPOSITORY}/pull/{NUMBER}' in stored[1]['text']
    assert not errors, errors
    print('Passed project PR controls: observed new head and handed merge control to GitHub')


if __name__ == '__main__':
    print(json.dumps(fake_github(sys.argv[1:])))
