import test from 'node:test';
import assert from 'node:assert/strict';
import {growthFamilyLabels, growthMethods, growthPerspectives, growthQuestion} from '../resident-growth-dialogue.mjs';

const family = (topic, key, anchors) => ({seed:{residentTwin:{topic, key}}, anchors});

test('an unambiguous topic keeps its short title; a Japanese particle is replaced by its cited clause', () => {
  const anchors = [
    {name:'レン', excerpt:'朝市の船は、朝8時に東の桟橋へ着きます。', focus:'時に'},
    {name:'ユイ', excerpt:'朝市の野菜を南口に届けます。', focus:'南口'},
  ];
  const market = family('朝市', 'market', anchors);
  const lighthouse = family('灯台', 'lighthouse', []);
  const labels = growthFamilyLabels([market, lighthouse]);
  assert.equal(labels.get('market'), '');
  assert.equal(labels.get('lighthouse'), '');
  const {title, question} = growthQuestion({topic:'朝市', locale:'ja', perspective:'timing', anchors, familyLabel:labels.get('market')});
  assert.equal(title, '朝市 · 時機の見極め');
  assert.match(question, /「朝8時に東の桟橋へ着きます」と「南口」/u);
});

test('six pairs sharing a topic retain distinct, bounded titles through every branch in either language', () => {
  const topic = 'morning market';
  const roots = ['Lee', 'Lee', 'Casey', 'Casey'].map(name => ({name, focus:'pier', excerpt:'Visit the pier for the morning market.'}));
  const families = [];
  for (let i = 0; i < roots.length; i++) {
    for (let j = i + 1; j < roots.length; j++) families.push(family(topic, i + '-' + j, [roots[i], roots[j]]));
  }
  const labels = growthFamilyLabels(families);
  assert.equal(new Set(labels.values()).size, 6);
  assert.equal(labels.get('0-1'), 'Lee × Lee');
  assert.match(labels.get('0-2'), /^Lee × Casey〔[0-9a-f]+〕$/u);
  assert.deepEqual(growthFamilyLabels([...families].reverse()), labels);
  for (const locale of ['ja', 'en']) {
    const titles = new Set();
    for (const {seed, anchors} of families) {
      for (const perspective of growthPerspectives) {
        for (const method of [null, ...growthMethods]) {
          const {title, question} = growthQuestion({topic, perspective, method, anchors, locale, familyLabel:labels.get(seed.residentTwin.key)});
          assert.ok(!titles.has(title), title);
          titles.add(title);
          assert.ok(title.length <= 80);
          assert.ok(question.length <= 360 && question.includes('pier'));
        }
      }
    }
    assert.equal(titles.size, 336);
  }
});

test('source clues distinguish different notes before adding names or identifiers', () => {
  const makeAnchor = focus => ({name:'Lee', focus, excerpt:'Check ' + focus + ' at the morning market.'});
  const families = [
    family('market', 'a', [makeAnchor('packing'), makeAnchor('sales')]),
    family('market', 'b', [makeAnchor('packing'), makeAnchor('boats')]),
  ];
  const labels = growthFamilyLabels(families);
  assert.deepEqual([...labels.values()], ['packing × sales', 'packing × boats']);
  const {title,question} = growthQuestion({topic:'🚦'.repeat(120), perspective:'evidence', method:'followup', locale:'en',
    anchors:[{excerpt:'Harbor notes', focus:'unrelated focus'}], familyLabel:'🌲'.repeat(120)});
  assert.ok(title.length <= 80 && title.isWellFormed());
  assert.ok(question.length <= 360 && question.includes('Harbor notes') && !question.includes('unrelated focus'));
});
