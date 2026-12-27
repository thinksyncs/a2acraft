"""Measure transfer and confusion through the real HimePiyo HTTP endpoint."""

import hashlib
import json
import subprocess

import diary_effect as d

# Both answers are possible destinations. Use only supported output characters.
PLACES = [
    ("としょかん", "こうえん"),
    ("すいぞくかん", "ゆうえんち"),
    ("はなばたけ", "みずうみ"),
    ("おんせん", "うみべ"),
    ("ぼくじょう", "ひろば"),
    ("しょうてんがい", "かわら"),
    ("びじゅつかん", "のうえん"),
    ("どうぶつえん", "みなと"),
]
PROBES = {
    "trained": ["あさはどこにいく？", "よるはどこへでかける？"],
    "near": ["あさはどこにいくの？", "よるはどこへでかけるの？"],
    "crossed": ["あさはどこへでかける？", "よるはどこにいく？"],
    "indirect": ["ひのでのころ、むかうのは？", "ほしがでたら、むかうのは？"],
    "unrelated": ["きょうのてんきは？", "すきなたべものは？", "なまえは？", "いまなんじ？"],
}
WEIGHTS = "8152de68df51fb2174d468eaeb6aa5209068719c57accadb943467a374d9a796"


def check_inputs(probes=PROBES):
    # Spelling changes alone need not change the normalized string or the encoder.
    with (d.root / "himepiyo.bin").open("rb") as stream:
        assert hashlib.file_digest(stream, "sha256").hexdigest() == WEIGHTS
    subprocess.run(
        ["node", "--input-type=module", "-e", """
          import assert from 'node:assert/strict';
          import {readFileSync} from 'node:fs';
          import {normalize, restore} from './resident-himepiyo.mjs';
          const probes = JSON.parse(readFileSync(0, 'utf8'));
          const model = restore([]);
          assert.equal(new Set(probes.map(normalize)).size, probes.length);
          const enc = probes.map(p => model.encode(p));
          for (let i=0; i<enc.length; i++) {
            for (let j=0; j<i; j++) assert.notDeepEqual(enc[i], enc[j]);
          }
        """],
        cwd=d.root, input=json.dumps(sum(probes.values(), [])).encode(), check=True,
    )


def ask(book, probes=PROBES):
    def reply(prompt):
        body = dict(id=book["id"], revision=book["revision"], prompt=prompt)
        return d.call("resident-voice", body)["answer"]

    return {name: [reply(p) for p in group] for name, group in probes.items()}


def run_arm(snapshot, books, reverse=False, shift=0):
    # Begin each arm at the same birth snapshots. Rotate lessons, not family rows.
    trained = []
    with d.server(snapshot):
        for i, book in enumerate(books):
            k = (i + shift) % len(books)
            places = PLACES[k][::-1] if reverse else PLACES[k]
            order = (0, 1) if k % 2 == 0 else (1, 0)
            for j in order:
                book = d.book_step(book, "teachVoice", prompt=PROBES["trained"][j], answer=places[j])
            assert book["stage"] == "infant" and not book["canGrow"]
            trained.append(book)
        rows = d.state()
    # Force reconstruction from disk, including the order of both lessons.
    with d.server(rows):
        before = d.state()
        results = [ask(b) for b in trained]
        assert d.state() == before
        for i, result in enumerate(results):
            pair = PLACES[(i + shift) % len(books)]
            assert result["trained"] == list(pair[::-1] if reverse else pair)
        if not reverse and not shift:
            for book in trained:
                d.book_step(book, "resetVoice")
            cleared = d.state()
            with_reset = {b["id"]: b for b in d.call("resident-family")["families"]}
            assert all(not b.get("voiceLessons") for b in with_reset.values())
    if not reverse and not shift:
        with d.server(cleared):
            return results, [ask(with_reset[b['id']]) for b in books]
    return results


def score(base, forward, reverse, shifted):
    def side(text, pair):
        hits = [i for i, place in enumerate(pair) if place in text]
        return hits[0] if len(hits) == 1 else None

    scores = {}
    for key, probes in PROBES.items():
        correct = opposite = copied = changes = flips = hits = 0
        for i, pair in enumerate(PLACES):
            for j in range(len(probes)):
                a, b = forward[i][key][j], reverse[i][key][j]
                if key != "unrelated":
                    flips += side(a, pair) == j and side(b, pair) == 1 - j
                for direction, text in enumerate((a, b)):
                    changes += text != base[i][key][j]
                    copied += text in pair
                    hits += any(p in text for p in pair)
                    if key != "unrelated":
                        correct += side(text, pair) == (j ^ direction)
                        opposite += side(text, pair) == (1 - (j ^ direction))
        n = len(probes) * len(PLACES) * 2
        scores[key] = dict(n=n, changed=changes, verbatim=copied, either=hits)
        if key != "unrelated":
            scores[key].update(correct=correct, opposite=opposite, paired=flips, pairs=n // 2)
    # In the shifted arm book i-1 received exactly the lessons of book i.
    matches = sum(
        a == b
        for i, own in enumerate(forward)
        for key in PROBES
        for a, b in zip(own[key], shifted[i - 1][key], strict=True)
    )
    same_base = sum(len({r[k][j] for r in base}) == 1 for k in PROBES for j in range(len(PROBES[k])))
    return dict(groups=scores, matched=matches, comparisons=len(base) * sum(map(len, PROBES.values())),
                same_base_prompts=same_base, distinct_base_prompts=sum(map(len, PROBES.values())))


def main():
    check_inputs()
    with d.inference(fixture=True) as peer:
        snapshot, books = d.generate(PLACES)
        assert [b["traits"]["interests"] for b in books] == list(map(list, PLACES))
        with d.server(snapshot):
            base = [ask(b) for b in books]
        forward, reset = run_arm(snapshot, books)
        reverse = run_arm(snapshot, books, reverse=True)
        shifted = run_arm(snapshot, books, shift=1)
        assert reset == base
        assert peer.calls == 0
    summary = score(base, forward, reverse, shifted)
    for i, pair in enumerate(PLACES):
        row = dict(places=pair, base=base[i], forward=forward[i], reverse=reverse[i], shifted=shifted[i])
        print("VOICE_ROW", json.dumps(row, ensure_ascii=False))
    print("VOICE_SUMMARY", json.dumps(summary))


if __name__ == "__main__":
    main()
