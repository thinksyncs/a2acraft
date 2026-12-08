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
    check_live_reading_position(page, origin, output)


def check_live_reading_position(page, origin, output):
    """Exercise a dense group in the shipped panel with a reliably timed incoming answer."""
    # The full village playthrough above covers the hit target and integration.
    # Isolate the panel here so a long reply arrives precisely while the reader
    # is near the bottom and the surrounding document is already scrolled.
    url = origin + '/conversation-density-fixture'
    shell = '''<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
        <link rel="stylesheet" href="/village.css"><style>
        *{box-sizing:border-box}body{margin:0}.spacer{height:600px}
        #outside{position:fixed;right:5px;top:5px;z-index:20}
        </style><div class="spacer"></div><main class="history-village"></main><div class="spacer"></div>
        <button id="outside">Map control</button>'''
    page.route(url, lambda route: route.fulfill(content_type='text/html', body=shell))
    page.goto(url)
    page.evaluate("""async () => {
        const {createVillageContext, villagePeopleAtPoint} = await import('/village-context.js');
        const {setLocale} = await import('/i18n.js');
        await setLocale(navigator.language.startsWith('ja') ? 'ja' : 'en');
        const point = {x:490, y:430}, title = '港の観測 · Harbor observations';
        const chats = Array.from({length:24}, (_, i) => {
            const id = 'chat-' + String(i + 1).padStart(2, '0');
            return {id, title, messages:[
                {role:'user', text:'Question ' + id + ' ' + '港の地図を確認。Read the map. '.repeat(6)},
                {role:'assistant', text:'Answer ' + id + ' ' + '観測結果を記録。Record the observations. '.repeat(8)}
            ]};
        });
        const residents = chats.map(c => ({conversationId:c.id, name:title, title, ...point}));
        const state = {point, chats, residents, homes:new Map(chats.map(c => [c.id, point]))};
        const nearby = createVillageContext({onTalk:() => {}});
        document.querySelector('main').append(nearby.element);
        nearby.update(state);
        const hits = villagePeopleAtPoint({residents, groups:[], x:point.x, y:point.y-6, scale:1});
        nearby.select(hits.map(hit => hit.person.conversationId));
        window.addEventListener('fixture-reply', ({detail:receipt}) => {
            chats[0].messages[1].text += '\\n' + '昼の観測を追加しました。 '.repeat(110) + receipt + ' chat-01';
            chats.at(-1).messages[1].text += '\\n' + receipt + ' chat-24';
            nearby.update({...state, residents:[...residents].reverse(), chats:[...chats].reverse()});
        });
        window.scrollTo(0, 600);
    }""")
    panel = page.locator('#village-context')
    expect(panel.locator('.village-context-stop')).to_have_count(24)
    expect(panel.locator('.village-context-title')).to_have_count(1)
    first = panel.locator('[data-conversation-id="chat-01"]')
    last = panel.locator('[data-conversation-id="chat-24"]')
    first_toggle, last_toggle = (card.locator('.village-context-row') for card in (first, last))
    expect(first_toggle).to_be_focused()
    page.keyboard.press('Enter')
    tab_count = 0
    while not last_toggle.evaluate('b => b === document.activeElement') and tab_count < 35:
        page.keyboard.press('Tab')
        tab_count += 1
    expect(last_toggle).to_be_focused()
    page.keyboard.press('Enter')
    outside = page.locator('#outside')

    def position():
        return last_toggle.evaluate("""b => {
            const r = b.getBoundingClientRect(), p = b.closest('details').getBoundingClientRect();
            return {y:r.top-p.top, outer:window.scrollY,
                visible:b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))};
        }""")

    results = []
    for case, focused in [('reading', last_toggle), ('outside', outside), ('offscreen', first_toggle)]:
        if case == 'outside':
            outside.click()
        if case == 'offscreen':
            # A reader can keep keyboard focus on an early card and then scroll
            # down with a mouse. Focus restoration must not pull them back up.
            first_toggle.evaluate('b => b.focus({preventScroll:true})')
        before = position()
        assert before['visible'] and before['outer'] > 0, (case, before)
        page.evaluate("id => dispatchEvent(new CustomEvent('fixture-reply', {detail:id}))", case)
        expect(focused).to_be_focused()
        after = position()
        assert after['visible'] and abs(after['y'] - before['y']) <= 2, (case, before, after)
        assert abs(after['outer'] - before['outer']) <= 1, (case, before, after)
        for card, key, other in ((first, 'chat-01', 'chat-24'), (last, 'chat-24', 'chat-01')):
            body = card.locator('.village-context-body')
            expect(body).to_be_visible()
            expect(body).to_contain_text(case + ' ' + key)
            expect(body).not_to_contain_text(case + ' ' + other)
        results.append({'focus':case, 'before':before, 'after':after})
    page.screenshot(path=output/'dense-live.png')
    (output/'dense-live.json').write_text(json.dumps({'tabsToLast':tab_count, 'refreshed':results}, indent=2))
