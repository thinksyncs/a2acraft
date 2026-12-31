"""Follow-up: compare two lessons with shared or differing question frames."""

import json

import diary_effect as d
from voice_transfer import PLACES, PROBES, ask, check_inputs

# A and B differ in the predicate only. Keep time, locations and number of
# examples balanced between the four two-lesson arms. AB repeats the first study.
TRAIN = {
    "A": ["あさはどこにいく？", "よるはどこにいく？"],
    "B": ["あさはどこへでかける？", "よるはどこへでかける？"],
}
TEST = {
    "head": ["あさはどこにむかう？", "よるはどこにむかう？"],
    "noun": ["あさのゆきさきは？", "よるのゆきさきは？"],
    "tail": ["どこへいこう、あさは？", "どこへいこう、よるは？"],
    "unrelated": PROBES["unrelated"],
}
ARMS = ("AB", "BA", "AA", "BB", "ABBA")


def experiment(snapshot, books, arm, flip):
    with d.server(snapshot):
        taught = []
        for i, book in enumerate(books):
            order = [0, 1] if i % 2 == 0 else [1, 0]
            for offset in range(0, len(arm), 2):
                for time in order:
                    prompt = TRAIN[arm[offset + time]][time]
                    target = PLACES[i][time ^ flip]
                    book = d.book_step(book, "teachVoice", prompt=prompt, answer=target)
            assert book["stage"] == "infant" and len(book["voiceLessons"]) == len(arm)
            taught.append(book)
        rows = d.state()
    with d.server(rows):
        return [ask(b, TEST) for b in taught]


def metrics(rows, baseline):
    scores = {}
    for name in TEST:
        correct = wrong = copies = paired = changed = 0
        for i, (forward, reverse) in enumerate(rows):
            for j in range(len(TEST[name])):
                choice = []
                for flip, predictions in enumerate((forward, reverse)):
                    text = predictions[name][j]
                    changed += text != baseline[i][name][j]
                    copies += text in PLACES[i]
                    if name == "unrelated":
                        continue
                    right, other = PLACES[i][j ^ flip], PLACES[i][1 - (j ^ flip)]
                    choice.append(right in text and other not in text)
                    correct += choice[-1]
                    wrong += other in text and right not in text
                paired += len(choice) == 2 and all(choice)
        scores[name] = dict(n=len(rows) * 2 * len(TEST[name]), changed=changed, verbatim=copies)
        if name != "unrelated":
            scores[name].update(paired=paired, correct=correct, opposite=wrong)
    return scores


def main():
    check_inputs({**TRAIN, **TEST})
    with d.inference(fixture=True) as peer:
        snapshot, books = d.generate(PLACES)
        with d.server(snapshot):
            baseline = [ask(book, TEST) for book in books]
        print("FRAME_BASE", json.dumps(baseline, ensure_ascii=False))
        for arm in ARMS:
            forward = experiment(snapshot, books, arm, 0)
            reverse = experiment(snapshot, books, arm, 1)
            rows = list(zip(forward, reverse, strict=True))
            for pair, (a, b) in zip(PLACES, rows, strict=True):
                row = dict(arm=arm, places=pair, forward=a, reverse=b)
                print("FRAME_ROW", json.dumps(row, ensure_ascii=False))
            print("FRAME_SUMMARY", json.dumps(dict(arm=arm, groups=metrics(rows, baseline))), flush=True)
        assert peer.calls == 0


if __name__ == "__main__":
    main()
