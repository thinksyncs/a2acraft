"""Play the resident-birth report on an isolated, automatically populated village."""
import base64
import json
from pathlib import Path

from playwright.sync_api import expect


def birth_fixture(folder, *, locale="ja"):
    # The active second conversation starts empty so the test sees a live birth,
    # rather than opening a map that was already populated with a child.
    chats = [
        {"id": "museum-visit", "characterName": "サラ", "title": "週末の相談", "messages": []},
        {"id": "tram-project", "characterName": "テオ", "title": "路面電車のアプリ", "messages": [
            {"id": "timetable-request", "role": "user", "text": "富山の路面電車の時刻表から、乗り換え時間を表示するWebアプリを開発したい。"}]},
    ]
    for chat in chats:
        chat["locale"] = locale
    (folder / "conversations.json").write_text(json.dumps(chats, ensure_ascii=False), encoding="utf-8")
    control = folder / "fake-control.json"
    control.write_text(json.dumps({"autoComplete": True}))
    return {"A2ACRAFT_FIXTURE_CONTROL": str(control)}


CAMERA = """el => ({x: +el.dataset.cameraX, y: +el.dataset.cameraY, zoom: +el.dataset.zoom,
    controller: el.dataset.controlledSquad, leader: el.dataset.controlledLeader,
    travel: el.dataset.travelling || '', following: el.dataset.cameraFollowing})"""

# Record the camera values after the actual draw, rather than deriving them from
# the planned animation path. The overhead images are the drawn canvas pixels.
RECORD_FLIGHT = """root => {
    const frames = [], images = {}, start = performance.now();
    const sample = () => {
        const {visitPhase:phase, visitDirection:direction, cameraX:x, cameraY:y, zoom} = root.dataset;
        if (phase && direction) {
            const last = frames.at(-1);
            if (!last || last.phase !== phase || last.direction !== direction ||
                last.x !== +x || last.y !== +y || last.zoom !== +zoom)
                frames.push({at:Math.round(performance.now()-start), phase, direction, x:+x, y:+y, zoom:+zoom});
            if (phase === 'crossing' && !images[direction])
                images[direction] = root.querySelector('#village-canvas').toDataURL('image/png').split(',')[1];
        }
    };
    const observer = new MutationObserver(sample);
    observer.observe(root,{attributes:true,attributeFilter:['data-visit-phase','data-visit-direction','data-zoom','data-camera-x','data-camera-y']});
    window.readBirthFlight = () => {sample(); observer.disconnect(); return {frames, images}};
}"""


def button_metrics(button, *, follow_text=None):
    result = button.evaluate("""(el, selector) => {
        const r=el.getBoundingClientRect(), label=el.querySelector(selector)||el;
        const style=getComputedStyle(label), buttonStyle=getComputedStyle(el);
        return {label:el.innerText.trim(), bounds:[r.x,r.y,r.width,r.height],
            centerHits:el.contains(document.elementFromPoint(r.x+r.width/2, r.y+r.height/2)),
            inViewport:r.left>=0 && r.right<=innerWidth+1 && r.top>=0 && r.bottom<=innerHeight+1,
            font:style.fontFamily, fontSize:parseFloat(style.fontSize), weight:style.fontWeight,
            color:style.color, background:buttonStyle.backgroundColor,
            horizontalOverflow:document.documentElement.scrollWidth>innerWidth+1};
    }""", follow_text or ':scope')
    assert min(result['bounds'][2:]) >= 44, result
    assert result['inViewport'] and result['centerHits'] and not result['horizontalOverflow'], result
    assert result['fontSize'] >= 14, result
    return result


def check_resident_birth(page, origin, output, *, reduced=False):
    output = Path(output)
    output.mkdir(parents=True, exist_ok=True)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.emulate_media(reduced_motion='reduce' if reduced else 'no-preference')
    assert page.request.post(origin+'/api/connect', headers={'X-Chat-UI':'1'}, data={'allowCloud':True}).ok
    state = lambda: page.request.get(origin+'/api/state').json()
    assert state()['residentTwin']['enabled'] is True
    page.goto(origin+'/?view=chat', wait_until='domcontentloaded')
    prompt = page.locator('#prompt')
    expect(prompt).to_be_focused()
    expect(page.locator('#mobile-chat')).to_have_value('museum-visit')
    owner = page.locator('#history-village')
    notice = page.locator('#birth-notice')
    back = page.locator('#birth-visit-return')
    page.locator('#workspace-map-tab').click()
    expect(owner).to_be_visible()
    # Save a recognisable starting viewpoint. This uses camera controls and leaves the party still.
    zoom_in = page.locator('#village-zoom-in')
    for _ in range(22):
        if owner.evaluate(CAMERA)['zoom'] >= .75:
            break
        zoom_in.click()
    canvas = page.locator('#village-canvas')
    for key in ['ArrowRight', 'ArrowDown', 'ArrowRight', 'ArrowRight']:
        canvas.press(key)
    page.locator('#town-nav-chat').click()
    expect(prompt).to_be_visible()
    prompt.fill('路面電車の週末の時刻表を使って、美術館に間に合う出発時刻を考えたい。')
    page.locator('#send-btn').click()
    expect(page.locator('.chat-panel.selected .msg.assistant').last).to_contain_text('Fixture result')
    expect(notice).to_be_visible(timeout=90000)
    expect(prompt).to_be_visible()  # Reporting the birth must not switch the user's view.
    snapshot = state()
    children = [chat for chat in snapshot['conversations'] if chat.get('residentTwin')]
    assert len(children)==1, children
    child = children[0]
    assert set(child['residentTwin']['sourceIds']) == {'museum-visit','tram-project'}
    expect(notice).to_contain_text(child['characterName'])
    if not reduced:
        page.locator('#workspace-map-tab').click()
        expect(owner).to_be_visible()
    start = owner.evaluate(CAMERA)
    metadata = {'locale':page.evaluate('navigator.language'), 'viewport':page.viewport_size,
                'reducedMotion': reduced, 'id':child['id'], 'name':child['characterName'],
                'title':child['title'], 'start':start, 'notice':button_metrics(notice, follow_text='.birth-notice-action')}
    owner.evaluate(RECORD_FLIGHT)
    page.screenshot(path=output/'01-report.png')
    if reduced:
        # Traverse the actual focus order, including when the report appears in chat.
        for presses in range(120):
            if notice.evaluate('el => el === document.activeElement'):
                break
            page.keyboard.press('Tab')
        else:
            raise AssertionError('The birth report is unreachable by Tab')
        metadata['tabsToReport'] = presses
        page.keyboard.press('Enter')
    elif page.evaluate('navigator.maxTouchPoints'):
        notice.tap()
    else:
        notice.click()
    expect(owner).to_have_attribute('data-visit-phase','arrived')
    expect(owner).to_have_attribute('data-visit-resident',child['id'])
    expect(page.locator('#birth-visit-name')).to_contain_text(child['characterName'])
    metadata['destination'] = owner.evaluate(CAMERA)
    marker = page.locator('#village-visit-marker')
    expect(marker).to_have_text(child['characterName'])
    metadata['marker'] = marker.evaluate("""el => {
        const rect=el.getBoundingClientRect(), frame=el.parentElement.getBoundingClientRect();
        // Allow only this pointer-transparent label to participate in hit testing.
        // This does not change its paint order, size or position.
        const old=el.style.pointerEvents; el.style.pointerEvents='auto';
        const [cx,cy]=[rect.left+rect.width/2,rect.top+rect.height/2];
        const hits=[-.3,0,.3].map(f=>document.elementFromPoint(cx+f*rect.width,cy));
        const ring=getComputedStyle(el,'::after');
        const ringCenter = rect.top+el.clientTop+parseFloat(ring.top)+parseFloat(ring.height)/2;
        const ringHit=document.elementFromPoint(cx,ringCenter);
        el.style.pointerEvents=old;
        const resident=[parseFloat(el.style.left)+frame.left,parseFloat(el.style.top)+frame.top];
        return {label:[cx,cy], uncovered:hits.every(hit=>hit===el),
                covering:hits.map(hit=>hit?.id || hit?.className), ringUncovered:ringHit===el,
                ringCover:ringHit?.id || ringHit?.className,
                resident, at:[+el.dataset.worldX,+el.dataset.worldY],
                targetInFrame:resident[0]>=frame.x && resident[0]<frame.right && resident[1]>=frame.y && resident[1]<frame.bottom};
    }""")
    assert all(metadata['marker'][key] for key in ('uncovered','ringUncovered','targetInFrame')), metadata['marker']
    metadata['back'] = button_metrics(back)
    page.screenshot(path=output/'03-close-up.png')
    if reduced:
        expect(back).to_be_focused()
        page.keyboard.press('Enter')
    elif page.evaluate('navigator.maxTouchPoints'):
        back.tap()
    else:
        back.click()
    expect(back).to_be_hidden()
    page.wait_for_function("""([start])=>{const d=document.querySelector('#history-village').dataset;
        return !d.visitPhase && Math.abs(+d.cameraX-start.x)<.2 && Math.abs(+d.cameraY-start.y)<.2 && Math.abs(+d.zoom-start.zoom)<.011}""",arg=[start])
    metadata['return'] = owner.evaluate(CAMERA)
    if reduced:
        expect(prompt).to_be_visible()
    else:
        expect(owner).to_be_visible()
    assert metadata['start']['controller'] == metadata['destination']['controller'] == metadata['return']['controller']
    assert metadata['start']['leader'] == metadata['destination']['leader'] == metadata['return']['leader']
    assert all(not metadata[key]['travel'] and metadata[key]['following']!='true' for key in ('start','destination','return'))
    page.screenshot(path=output/'05-return.png')
    flight = page.evaluate('window.readBirthFlight()')
    metadata['frames'] = flight['frames']
    for direction, pixels in flight['images'].items():
        (output/('02-outbound-overhead.png' if direction=='outbound' else '04-return-overhead.png')).write_bytes(base64.b64decode(pixels))
    for direction in ('outbound','return'):
        frames = [f for f in flight['frames'] if f['direction']==direction]
        if reduced:
            assert all(f['phase']=='arrived' for f in frames), frames
        else:
            phases = list(dict.fromkeys(f['phase'] for f in frames if f['phase']!='arrived'))
            assert phases == ['ascent','crossing','descent'], (direction,frames)
            assert min(f['zoom'] for f in frames) < min(start['zoom'],metadata['destination']['zoom']), frames
    assert not errors, errors
    (output/'metrics.json').write_text(json.dumps(metadata,ensure_ascii=False,indent=2)+'\n', encoding='utf-8')
    print(f"Passed {metadata['locale']} {page.viewport_size}, birth of {child['characterName']}, map visit and return, reduced motion {reduced}")
