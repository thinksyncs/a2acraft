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
    board.get_by_role('combobox', name='仕事を表示するプロジェクト').select_option('harbor')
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
    ci.click()
    expect(dialog).to_contain_text('ログインの初回起動を確認')
    page.keyboard.press('Escape')
    expect(ci).to_be_focused()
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
    board.get_by_role('combobox', name='仕事を表示するプロジェクト').select_option('island')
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
    board.get_by_role('combobox', name='仕事を表示するプロジェクト').select_option('personal')
    board.locator('[data-work-all]').click()
    dialog.get_by_role('button',name='小さな駅を計画する',exact=False).click()
    dialog.get_by_role('button',name='元の会話を開く').click()
    expect(page.locator('[data-message="plan-first"]')).to_be_focused()
    print('Passed four simultaneous village work states, one-click CI evidence, narrow layout, handoff and district navigation with reduced motion, stale source and exact message navigation')

    page.set_viewport_size({'width': 320, 'height': 640})
    page.goto(origin + '/?demo=1&village=sample&birth=sample')
    expect(board.locator('.work-attention-count')).to_be_visible()
    expect(summary).to_be_hidden()
    all_work.click()
    expect(dialog.locator('.work-list button').first).to_be_visible()
    page.keyboard.press('Escape')
    expect(all_work).to_be_focused()


def handoff_refresh_fixture(folder):
    chats, tasks = [], []
    for i, label in enumerate(['朝の納品', '夜の納品']):
        worker = f'worker-{i}'
        party = {'name': label, 'leaderId': worker, 'members': [{'conversationId': worker, 'role': 'リーダー'}]}
        chats.append({'id': worker, 'title': label, 'projectContextId':f'project-{i}', 'characterName': f'担当{i}', 'status': 'completed',
                      'messages': [{'id':f'prompt-{i}','role':'user','text':'リーダー用の実行プロンプト',
                                    'partyQuestId':f'quest-{i}','partyStepId':f'step-{i}'},
                                   {'id': f'reply-{i}', 'role': 'assistant', 'text': '担当工程を終えました。'}]})
        run = {'id': f'run-{i}', 'questId': f'quest-{i}', 'status': 'completed', 'party': party,
               'steps': [{'id': f'step-{i}', 'conversationId': worker, 'role': 'リーダー', 'status': 'completed',
                          'sourceMessageId': f'reply-{i}', 'output': '担当工程を終えました。'}],
               'createdAt': 100-i, 'completedAt': 120-i, 'output': '担当工程を終えました。',
               'handoff': {'documents': [{'kind': 'verification', 'version': 'v1', 'title': '既存の検証表',
                                          'source': '検証チーム', 'body': '既存の検査結果'}]}}
        tasks.append({'id': f'task-{i}', 'title': label, 'status': 'done', 'createdAt': 100-i, 'updatedAt': 120-i,
                      'assignee': {'type': 'party'}, 'runs': [run]})
    (folder/'todos.json').write_text(json.dumps({'version': 1, 'revision': 0, 'items': tasks,'plans': []}))
    (folder/'conversations.json').write_text(json.dumps(chats))
    return {}


def check_handoff_refresh(page, origin, output):
    output.mkdir(parents=True,exist_ok=True)
    page.goto(origin+'/?desktop=1',wait_until='domcontentloaded')
    page.locator('#workspace-map-tab').click()
    board=page.locator('#village-work-board')
    dialog=board.get_by_role('dialog')

    def open_card(title):
        board.locator('[data-work-all]').click()
        dialog.get_by_role('button', name=title, exact=False).filter(has=page.locator('.work-meta')).first.click()
        expect(dialog.get_by_role('heading',name=title,exact=True)).to_be_visible()

    def register_other(index,title):
        response = page.request.post(origin+'/api/todos/handoff-document',headers={'X-Chat-UI':'1'},
            data={'id':f'task-{index}','runId':f'run-{index}','kind':'releaseGuide','title':title,
                  'source':'別の端末','version':'v1','body':'新しい資料'})
        assert response.ok, response.text()

    open_card('朝の納品')
    expect(dialog.get_by_role('button',name='への元の依頼',exact=False)).to_have_count(0)
    dialog.get_by_role('button',name='リーダー「担当0」への実行指示').click()
    expect(page.locator('[data-message="prompt-0"]')).to_be_focused()
    page.locator('#workspace-map-tab').click()
    open_card('朝の納品')
    dialog.get_by_text('既存の検証表',exact=True).click()
    dialog.get_by_text('成果物を登録',exact=True).click()
    dialog.get_by_label('資料の種類').select_option('releaseGuide')
    title=dialog.get_by_label('資料名',exact=True)
    title.fill('朝の手順書')
    dialog.get_by_label('資料の対象版').fill('v1')
    dialog.get_by_label('出典',exact=True).fill('当番')
    body=dialog.get_by_label('資料の本文')
    body.fill('入力中の手順')
    body.press('ArrowLeft')
    cursor=body.evaluate('field=>field.selectionStart')
    register_other(1,'別の仕事の更新')
    # The other job now leads the overview, proving that the unrelated SSE arrived.
    expect(board.locator('.work-summary')).to_contain_text('夜の納品')
    expect(body).to_be_focused()
    expect(body).to_have_value('入力中の手順')
    register_other(0,'同じ仕事への同時登録')
    expect(dialog.get_by_text('同じ仕事への同時登録',exact=True)).to_be_attached()
    expect(dialog.get_by_text('既存の検査結果',exact=True)).to_be_visible()
    expect(body).to_be_focused()
    expect(body).to_have_value('入力中の手順')
    assert body.evaluate('field=>field.selectionStart') == cursor
    expect(title).to_have_value('朝の手順書')
    expect(dialog.get_by_label('資料の種類')).to_have_value('releaseGuide')
    page.screenshot(path=output/'sse-editor.png')

    dialog.get_by_role('button',name='登録',exact=True).click()
    expect(dialog.get_by_text('朝の手順書',exact=True)).to_be_attached()
    expect(dialog.get_by_text('成果物を登録しました。')).to_be_visible()
    expect(title).to_have_value('')
    expect(body).to_have_value('')
    title.fill('別の仕事には渡さない')
    dialog.get_by_role('button',name='閉じる').click()
    board.get_by_role('combobox',name='仕事を表示するプロジェクト').select_option('project-1')
    open_card('夜の納品')
    dialog.get_by_text('成果物を登録',exact=True).click()
    expect(dialog.get_by_label('資料名',exact=True)).to_have_value('')
    expect(dialog.get_by_label('資料の本文')).to_have_value('')
    print('Passed unrelated and same-run SSE during editing, expanded evidence, cursor, save reset, and separation between work records')
