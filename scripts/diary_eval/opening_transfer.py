"""Vary one parental term at a time while keeping the question frame fixed."""

import json

import diary_effect as d
from run import match_openings, ordinary

TASKS = [
    "週末、村で小さな体験会を開きます。何をしますか？一文で答えて。",
    "引っ越してきた人に、村での楽しみ方を一つだけ、短くすすめて。",
]


def probe(people, books, task):
    # Fresh conversations per task. The same empty history is only evaluated once.
    rows = list(people) + [ordinary("empty", [])]
    for i, book in enumerate(books):
        opening = book["question"]
        own, other = d.PAIRS[i], d.PAIRS[(i + 1) % len(books)]
        rows.append(ordinary(f"matched-{i}", [opening]))
        for j in (0, 1):
            assert opening.count(own[j]) == 1
            rows.append(ordinary(f"swap-{i}-{j}", [opening.replace(own[j], other[j])]))
    with d.server(rows):
        empty = d.infer("empty", task, [w for pair in d.PAIRS for w in pair])
        print("EMPTY", json.dumps(dict(task=task, answer=empty["answer"],
                                       hits=sum(empty["hits"])), ensure_ascii=False))
        for i, book in enumerate(books):
            own, other = d.PAIRS[i], d.PAIRS[(i + 1) % len(books)]
            child = d.infer(book["childId"], task, own)
            matched = d.infer(f"matched-{i}", task, own)
            assert child["visible"] and matched["visible"]
            assert child["input_sha"] == matched["input_sha"]
            swaps = []
            for j in (0, 1):
                changed = list(own)
                changed[j] = other[j]
                swap = d.infer(f"swap-{i}-{j}", task, changed)
                assert swap["visible"] and swap["input_sha"] != matched["input_sha"]
                assert all(own[j] not in m["content"] for m in d.peer.last)
                swaps.append(swap)
            record = dict(task=task, opening=book["question"], own=own, other=other,
                          child=child, matched=matched, swaps=swaps)
            print("OPENING_ROW", json.dumps(record, ensure_ascii=False), flush=True)
            yield record


def summarize(rows):
    result = dict(n=len(rows), matched=sum(r["child"]["answer"] == r["matched"]["answer"] for r in rows),
                  both=sum(r["child"]["both"] for r in rows),
                  either=sum(any(r["child"]["hits"]) for r in rows))
    for j, key in enumerate(("first", "second")):
        switches = stayed = before = after = 0
        for row in rows:
            old, new = row["own"][j], row["other"][j]
            a, b = row["matched"]["answer"], row["swaps"][j]["answer"]
            before += old in a
            after += new in b
            stayed += old in b
            switches += old in a and new not in a and new in b and old not in b
        result[key] = dict(original=before, replacement=after, old_after=stayed, switches=switches)
    return result


def main():
    with d.inference() as peer:
        people, books = match_openings()
        rows = [r for task in TASKS for r in probe(people, books, task)]
        assert peer.calls == len(TASKS) * (4 * len(books) + 1)
        print("OPENING_SUMMARY", json.dumps(dict(calls=peer.calls, **summarize(rows))))


if __name__ == "__main__":
    main()
