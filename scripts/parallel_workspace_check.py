"""Exercise two independent input screens against the desktop server and local Codex fixture."""
import json
from playwright.sync_api import expect


def parallel_workspace_fixture():
    """Use held turns to prove real overlap without depending on response delays."""
    control = None

    def allow_replies(enabled):
        # The protocol fixture reads this on every request; replace it atomically.
        temporary = control.with_suffix('.tmp')
        temporary.write_text(json.dumps({'autoComplete': enabled}), encoding='utf-8')
        temporary.replace(control)

    def prepare(folder):
        nonlocal control
        control = folder / 'parallel-codex.json'
        allow_replies(False)
        initial = [{'id': 'ui-review', 'title': 'A2ACraft UI', 'messages': []}]
        (folder / 'conversations.json').write_text(json.dumps(initial), encoding='utf-8')
        return {'A2ACRAFT_FIXTURE_CONTROL': str(control)}

    def check(page, origin, output):
        output.mkdir(parents=True, exist_ok=True)
        connect = page.request.post(origin + '/api/connect', headers={'X-Chat-UI': '1'}, data={'allowCloud': True})
        assert connect.ok, connect.status
        page.emulate_media(reduced_motion='reduce')
        page.goto(origin + '/?view=chat')
        prompt = page.locator('#prompt')
        selected = page.locator('#mobile-chat')
        send = page.locator('#send-btn')
        stop = page.locator('#stop-btn')
        tabs = page.locator('.workspace-chat-tab')
        first, second = tabs.nth(0), tabs.nth(1)
        expect(selected).to_have_value('ui-review')
        expect(prompt).to_be_focused()
        a1 = 'A2ACraftの村の文字サイズを確認'
        b1 = 'A2ACraftの並列入力を確認'
        prompt.fill(a1)
        page.locator('#workspace-add-chat').click()
        expect(tabs).to_have_count(2)
        expect(second).to_have_attribute('aria-selected', 'true')
        expect(selected).not_to_have_value('ui-review')
        other_id = selected.input_value()
        prompt.fill(b1)
        first.click()
        expect(prompt).to_have_value(a1)
        send.click()
        expect(first).to_have_attribute('data-running-count', '1')
        expect(stop).to_be_enabled()
        second.click()
        expect(prompt).to_have_value(b1)
        expect(send).to_be_enabled()
        send.click()
        expect(second).to_have_attribute('data-running-count', '1')
        expect(stop).to_be_enabled()

        def records():
            state = page.request.get(origin + '/api/state').json()
            return {chat['id']: chat for chat in state['conversations']}

        simultaneous = records()
        assert all(simultaneous[key]['status'] == 'running' for key in ('ui-review', other_id))
        assert simultaneous['ui-review']['threadId'] and simultaneous[other_id]['threadId']
        assert simultaneous['ui-review']['threadId'] != simultaneous[other_id]['threadId']
        page.screenshot(path=output / 'parallel-running.png')
        a2, b2 = 'Review the map controls.', 'Review chat switching.'
        prompt.fill(b2)
        first.click()
        expect(prompt).to_have_value('')
        prompt.fill(a2)
        page.reload()
        expect(selected).to_have_value('ui-review')
        expect(prompt).to_have_value(a2)
        expect(first).to_have_attribute('data-running-count', '1')
        second.click()
        expect(prompt).to_have_value(b2)
        stop.click()
        expect(second).to_have_attribute('data-running-count', '0')
        stopped = records()
        assert stopped[other_id]['status'] == 'cancelled' and stopped['ui-review']['status'] == 'running'
        # B can restart and finish while A is still held. A then resumes its own draft.
        allow_replies(True)
        send.click()
        expect(page.locator('.messages[data-chat="' + other_id + '"]')).to_contain_text('Fixture result 3')
        expect(second).to_have_attribute('data-running-count', '0')
        assert records()['ui-review']['status'] == 'running'
        first.click()
        expect(prompt).to_have_value(a2)
        stop.click()
        expect(first).to_have_attribute('data-running-count', '0')
        send.click()
        expect(page.locator('.messages[data-chat="ui-review"]')).to_contain_text('Fixture result 4')
        expect(first).to_have_attribute('data-running-count', '0')
        final = records()
        for key, requests, reply in [('ui-review', [a1, a2], 'Fixture result 4'),
                                     (other_id, [b1, b2], 'Fixture result 3')]:
            messages = final[key]['messages']
            assert [m['text'] for m in messages if m['role'] == 'user'] == requests
            assert [m['text'] for m in messages if m['role'] == 'assistant' and m['text']] == [reply]
            assert final[key]['status'] == 'completed'
        evidence = [{ 'conversationId': key, 'threadId': simultaneous[key]['threadId'],
                      'duringOverlap': simultaneous[key]['status'], 'afterStop': stopped[key]['status'],
                      'finalStatus': final[key]['status'] } for key in ('ui-review', other_id)]
        (output / 'turns.json').write_text(json.dumps(evidence, indent=2) + '\n', encoding='utf-8')
        print('Passed overlapping desktop chat turns, isolated drafts, scoped stop, and independent replies')

    return prepare, check
