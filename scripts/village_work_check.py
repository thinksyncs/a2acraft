"""Check the village overview and its evidence against isolated saved project records."""
import json
import time

from playwright.sync_api import expect


def work_fixture(folder):
    now = int(time.time() * 1000)
    projects, chats = [], []
    for key, name, stale in [('harbor', 'Harbor', False), ('island', 'Island', True)]:
        url = f'https://github.com/example/{key}/pull/7'
        head = '13' * 20
        job = {'id': 'publish', 'repoId': 'r1', 'title': 'ログインの初回起動を確認', 'task': 'ブラウザが開くことを確認する',
               'role': 'Luca', 'kind': 'publish', 'status': 'done', 'completedAt': now - 45000, 'url': url,
               'conversationId': key + '-chat', 'dependencies': []}
        chats.append({'id': key + '-chat', 'title': 'Navigation log', 'status': 'completed',
                      'project': {'id': key, 'jobId': 'publish', 'repoId': 'r1'},
                      'messages': [{'id': key+'-turn', 'role': 'user', 'text': 'ブラウザが開くことを確認する'}]})
        github = {'headSha': head, 'headRef': 'fix/navigation', 'baseRef': 'main', 'state': 'open',
                  'fetchedAt': now - (900000 if stale else 30000), 'updatedAt': now - 40000,
                  'stale': stale, 'ci': {'status': 'failure', 'headSha': head, 'checks': [
                      {'name': '初回起動テスト', 'status': 'failure', 'url': url+'/checks', 'updatedAt': now - 45000}]}}
        projects.append({'id': key, 'name': name, 'goal': 'Restore routes', 'automatic': False, 'paused': False,
                         'repositories': [{'id': 'r1', 'name': key, 'source': 'https://github.com/example/'+key, 'base': 'main'}],
                         'jobs': [job], 'events': [], 'pullRequests': [{'repoId':'r1', 'url':url, 'github':github}]})
    projects[0]['jobs'].extend([
        {'id':'repair', 'title':'起動失敗の原因を修正', 'task':'Repair routes', 'kind':'implement', 'status':'queued',
         'role':'Mira', 'conversationId':'repair-chat', 'dependencies':['publish']},
        {'id':'plan', 'title':'Map survey', 'task':'Survey routes', 'kind':'plan', 'status':'done', 'role':'Emma',
         'output':'The map survey is complete.', 'dependencies':[], 'completedAt':now - 120000},
    ])
    chats.append({'id':'repair-chat', 'title':'修正担当の会話', 'characterName':'Mira', 'status':'idle',
                  'project':{'id':'harbor','jobId':'repair'}, 'messages':[
                      {'id':'repair-request','role':'user','text':'初回起動の失敗箇所を修正する', 'createdAt':now-60000}]})
    harbor = projects[0]
    for number, repo, title, owner, ci_state in [
        (8, 'web', '公開ページのマージ', 'ユキ', 'success'),
        (9, 'login', 'ログイン画面を検証', 'ミラ', 'pending'),
        (10, 'mac', 'Mac版を配布', 'エマ', 'success'),
    ]:
        url = f'https://github.com/example/{repo}/pull/{number}'
        sha = str(number).zfill(2) * 20
        github = {'headSha':sha, 'headRef':'work/'+repo, 'baseRef':'main', 'state':'open',
                  'fetchedAt':now, 'updatedAt':now-90000, 'canMerge':ci_state == 'success', 'isDraft':False, 'ci':{'status':ci_state, 'headSha':sha, 'checks':[]}}
        if repo == 'mac':
            github.update({'state':'merged', 'mergeSha':sha, 'delivery':{'evidence':[
                {'kind':'release', 'label':'v1.2', 'sha':sha, 'status':'success', 'at':now-5000,
                 'url':'https://github.com/example/mac/releases/tag/v1.2'}]}})
        harbor['repositories'].append({'id':repo, 'name':repo, 'source':'https://github.com/example/'+repo, 'base':'main'})
        harbor['jobs'].append({'id':repo, 'repoId':repo, 'title':title, 'task':title, 'role':owner, 'kind':'publish',
                              'status':'done', 'completedAt':now-90000, 'url':url, 'dependencies':[]})
        harbor['pullRequests'].append({'repoId':repo, 'url':url, 'github':github})
    chats.append({'id':'planning', 'title':'計画の相談', 'status':'completed', 'messages':[
        {'id':'plan-first', 'role':'user', 'text':'小さな駅を計画する'}, {'id':'first-result','role':'assistant','text':'最初の計画'},
        {'id':'plan-second','role':'user','text':'次の駅を追加する'}, {'id':'next-result','role':'assistant','text':'次の計画'},
    ]})
    (folder/'projects.json').write_text(json.dumps({'version':1,'revision':0,'items':projects}),encoding='utf-8')
    (folder/'conversations.json').write_text(json.dumps(chats),encoding='utf-8')
    return {}


def check_handoff_and_district(page, board, dialog, output):
    publish = '[data-work-id="project:harbor:publish"]'
    board.locator('[data-work-all]').click()
    dialog.locator('[data-work-id="project:harbor:repair"]').click()
    dialog.get_by_role('button', name='地図で引き継ぎを見る').click()
    expect(dialog).not_to_be_visible()
    road = page.locator('[data-work-handoff]:visible')
    expect(road).to_have_count(1)
    expect(road).to_be_in_viewport(ratio=1)
    page.screenshot(path=output/'handoff-map.png')
    road.click()
    dialog.locator(publish).click()
    expect(dialog).to_contain_text('CI失敗')
    expect(dialog.get_by_role('link',name='初回起動テスト')).to_be_visible()
    page.keyboard.press('Escape')

    page.locator('#village-fit').click()
    expect(road).not_to_be_visible()
    board.locator('select').select_option('harbor')
    harbor = page.locator('[data-work-district][data-work-ids*="project:harbor:publish"]:visible')
    expect(harbor).to_be_visible()
    expect(harbor).to_contain_text('要対応')
    harbor.click()
    expect(dialog.locator('[data-work-id="project:island:publish"]')).to_have_count(0)
    dialog.locator(publish).click()
    expect(dialog).to_contain_text('CI失敗')
    page.keyboard.press('Escape')


def check_village_work(page, origin, output):
    output.mkdir(parents=True, exist_ok=True)
    page.emulate_media(reduced_motion='reduce')
    page.goto(origin + '/?desktop=1',wait_until='domcontentloaded')
    page.locator('#workspace-map-tab').click()
    board = page.locator('#village-work-board')
    summary = board.locator('.work-summary')
    dialog = board.get_by_role('dialog')
    ci = summary.locator('[data-work-id="project:harbor:publish"]')
    expect(ci).to_contain_text('CI失敗')
    expect(ci).to_contain_text('ログインの初回起動を確認')
    expect(summary).to_contain_text('CI成功・PR確認待ち')
    expect(summary).to_contain_text('CI実行待ち・実行中')
    expect(summary).to_contain_text('リリース公開済み')
    for title in ['公開ページのマージ','ログイン画面を検証','Mac版を配布']:
        expect(summary).to_contain_text(title)
    for card in summary.locator('button').all():
        expect(card).to_be_in_viewport(ratio=1)
    expect(page.locator('#village-find')).to_be_in_viewport(ratio=1)
    expect(page.locator('#village-motion')).to_be_in_viewport(ratio=1)
    page.screenshot(path=output/'overview.png')
    page.set_viewport_size({'width': 390, 'height': 844})
    for card in summary.locator('button').all():
        expect(card).to_be_in_viewport(ratio=1)
        assert card.bounding_box()['height'] >= 44
    expect(page.locator('#village-find')).to_be_in_viewport(ratio=1)
    expect(page.locator('#village-motion')).to_be_in_viewport(ratio=1)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    twin = page.locator('#village-resident-twin').bounding_box()
    leader = page.locator('#village-leader-toggle').bounding_box()
    assert twin['y'] + twin['height'] <= leader['y'], (twin, leader)
    page.screenshot(path=output/'overview-narrow.png')
    page.set_viewport_size({'width': 1024, 'height': 646})
    ci.click()
    expect(dialog).to_be_visible()
    expect(dialog).to_contain_text('ブラウザが開くことを確認する')
    expect(dialog).to_contain_text('外部の最終確認')
    expect(dialog.get_by_role('link',name='初回起動テスト')).to_have_attribute('href',
        'https://github.com/example/harbor/pull/7/checks')
    page.screenshot(path=output/'ci-evidence.png')
    page.keyboard.press('Escape')
    expect(ci).to_be_focused()
    all_work = board.locator('[data-work-all]')
    all_work.click()
    repair = dialog.locator('[data-work-id="project:harbor:repair"]')
    repair.click()
    dialog.get_by_role('button',name='ログインの初回起動を確認',exact=False).click()
    expect(dialog).to_contain_text('CI失敗')
    back = dialog.get_by_role('button',name='戻る',exact=True)
    back.click()
    expect(dialog.locator('h2')).to_have_text('起動失敗の原因を修正')
    back.click()
    expect(repair).to_be_focused()
    page.keyboard.press('Escape')
    expect(all_work).to_be_focused()
    check_handoff_and_district(page,board,dialog,output)
    board.locator('select').select_option('island')
    stale = summary.locator('[data-work-id="project:island:publish"]')
    expect(stale).to_contain_text('更新不明')
    expect(ci).to_have_count(0)
    stale.focus()
    page.keyboard.press('Enter')
    expect(dialog).to_contain_text('最後に確認できた記録')
    expect(dialog.get_by_role('link',name='初回起動テスト')).to_have_attribute('href',
        'https://github.com/example/island/pull/7/checks')
    dialog.get_by_role('button',name='元の会話を開く').click()
    expect(page.locator('#mobile-chat')).to_have_value('island-chat')
    page.locator('#workspace-map-tab').click()
    board.locator('select').select_option('personal')
    board.locator('[data-work-all]').click()
    dialog.get_by_role('button',name='小さな駅を計画する',exact=False).click()
    dialog.get_by_role('button',name='元の会話を開く').click()
    expect(page.locator('[data-message="plan-first"]')).to_be_focused()
    print('Passed four simultaneous village work states, one-click CI evidence, narrow layout, handoff and district navigation with reduced motion, stale source and exact message navigation')
