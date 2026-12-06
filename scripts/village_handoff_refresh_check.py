"""Keep a work-card editor usable while the village receives server-sent events."""
import json

from playwright.sync_api import expect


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
