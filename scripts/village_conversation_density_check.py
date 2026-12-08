"""Play the village with distinct conversations whose displayed titles coincide."""

import json

from playwright.sync_api import expect

from village_roadworks_check import frame_point

TOPIC = '港の予報 · Harbor forecast'
KEYS = ('beacon', 'market', 'ferry')
NOTES = {
    'beacon': '岬の灯台の点検記録を読み、今晩に備えてください。Inspect the headland beacon before dusk.',
    'market': '市場へ運ぶ野菜の個数と時刻を調べてください。Check the boxes for the morning market.',
    'ferry': '明日のフェリー出航時刻を整理してください。Confirm the ferry departure at the east quay.',
}


def density_fixture(folder):
    chats = []
    for key in KEYS:
        chats.append({'id': key, 'characterName': TOPIC, 'title': TOPIC, 'status': 'completed',
                      'messages': [
                          {'id': key + '-q', 'role': 'user', 'text': (NOTES[key] + ' ') * 5 + 'Last request ' + key},
                          {'id': key + '-a', 'role': 'assistant', 'text': ('観測結果を記録しました。We recorded the observations. ' * 6) + 'Final answer ' + key}]})
    (folder / 'conversations.json').write_text(json.dumps(chats, ensure_ascii=False), encoding='utf-8')
    party = {'name': 'Harbor crew', 'leaderId': KEYS[0], 'members': [
        {'conversationId': key, 'role': '観測'} for key in KEYS]}
    (folder / 'party.json').write_text(json.dumps({'version': 1, 'revision': 0, 'party': party, 'quest': None}),
                                       encoding='utf-8')
    return {}


def check_density(page, origin, output):
    output.mkdir(parents=True, exist_ok=True)
    errors = []
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.emulate_media(reduced_motion='reduce')
    # Restore a real saved party stopped on the road. The two companions share
    # a location well away from the leader's squad flag and the map controls.
    page.add_init_script("""if (!localStorage.getItem('chat-ui-village-view')) {
        const leader = {x:470, y:400}, crossing = {x:570, y:400};
        localStorage.setItem('chat-ui-village-view', JSON.stringify({
            camera:{x:465, y:380, zoom:1.8}, mode:'2d',
            hero:{point:leader, members:[leader,crossing,crossing], heading:0}
        }));
    }""")
    page.goto(origin + '/?view=village', wait_until='domcontentloaded')
    panel = page.locator('#village-context')
    expect(panel).to_be_visible()
    summary = panel.locator(':scope > summary')
    if panel.evaluate('p => p.open'):
        summary.click()
    point = frame_point(page, [570, 391])
    assert point['hit'] == 'village-canvas', (point, page.locator('#history-village').evaluate('e => ({...e.dataset})'))
    page.mouse.click(point['x'], point['y'])
    market = panel.locator('[data-conversation-id="market"]')
    ferry = panel.locator('[data-conversation-id="ferry"]')
    expect(market).to_be_visible()
    expect(ferry).to_be_visible()
    expect(panel.locator('.village-context-stop')).to_have_count(2)
    expect(panel.locator('.village-context-title')).to_have_count(1)
    expect(panel.locator('.village-context-heading').get_by_text(TOPIC, exact=True)).to_have_count(1)
    for card, key in ((market, 'market'), (ferry, 'ferry')):
        expect(card.locator('.village-context-preview')).to_contain_text(NOTES[key][:13])
    page.screenshot(path=output/'nearby.png')
    camera = page.locator('#history-village').evaluate('e => [e.dataset.cameraX,e.dataset.cameraY,e.dataset.zoom]')
    heights = market.evaluate("""e=>({card:e.querySelector('button').getBoundingClientRect().height,
        excerpt:e.querySelector('.village-context-preview').getBoundingClientRect().height})""")
    for card, key in ((market, 'market'), (ferry, 'ferry')):
        toggle = card.locator('.village-context-row')
        if key == 'market':
            toggle.click()
        else:
            toggle.focus()
            page.keyboard.press('Enter')
        expect(toggle).to_have_attribute('aria-expanded', 'true')
        expect(card.locator('.village-context-body')).to_contain_text('Last request ' + key)
        expect(card.locator('.village-context-body')).to_contain_text('Final answer ' + key)
        expect(card.locator('.village-context-body')).not_to_contain_text('Final answer ' + ('ferry' if key == 'market' else 'market'))
    expect(market.locator('.village-context-body')).to_be_visible()
    expect(page.locator('#village-speech')).to_be_hidden()
    expect(page.locator('#prompt')).to_be_hidden()
    assert page.locator('#history-village').evaluate('e => [e.dataset.cameraX,e.dataset.cameraY,e.dataset.zoom]') == camera
    page.screenshot(path=output/'expanded.png')
    page.keyboard.press('Escape')
    expect(ferry.locator('.village-context-row')).to_have_attribute('aria-expanded','false')
    expect(ferry.locator('.village-context-row')).to_be_focused()
    expect(market.locator('.village-context-row')).to_have_attribute('aria-expanded','true')
    size = panel.locator('.conversation-text-size select')
    font = {}
    for setting in ('small','standard','large'):
        size.select_option(setting)
        font[setting] = market.locator('.village-context-message').first.evaluate('e => parseFloat(getComputedStyle(e).fontSize)')
    assert font['small'] < font['standard'] < font['large'], font
    page.reload(wait_until='domcontentloaded')
    expect(panel).to_be_visible()
    if not panel.evaluate('p => p.open'):
        summary.click()
    expect(size).to_have_value('large')
    expect(panel.locator('.village-context-preview').first).to_have_css('font-size', str(round(font['large'])) + 'px')
    # Visiting via the explicit action keeps its historical behavior. The
    # speech bubble can reveal the unabridged response without leaving town.
    visit_card = panel.locator('.village-context-stop:not([data-conversation-id="beacon"])').first
    key = visit_card.get_attribute('data-conversation-id')
    visit_card.locator('.village-context-row').click()
    visit_card.locator('.village-context-visit').click()
    speech = page.locator('#village-speech')
    expect(speech).to_have_attribute('data-conversation-id', key)
    answer = speech.locator('#village-speech-text section').filter(has_text='We recorded')
    read = answer.locator('.encounter-passage-toggle')
    tail = 'Final answer ' + key
    expect(answer).not_to_contain_text(tail)
    read.click()
    expect(read).to_have_attribute('aria-expanded', 'true')
    expect(answer).to_contain_text(tail)
    expect(page.locator('#prompt')).to_be_hidden()
    page.screenshot(path=output/'speech.png')
    read.click()
    expect(answer).not_to_contain_text(tail)
    assert not errors, errors
    (output/'result.json').write_text(json.dumps({'overlapping': ['market', 'ferry'], 'row':heights, 'font':font,
        'viewport':page.viewport_size,'locale':page.locator('html').get_attribute('lang'),'errors':errors}, ensure_ascii=False, indent=2), encoding='utf-8')
