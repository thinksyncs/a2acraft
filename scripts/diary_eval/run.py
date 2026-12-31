"""Measure topic retention with real local replies, matched histories and no personal chats."""

import copy
import json
import tempfile
from pathlib import Path

import diary_effect as d

BASELINE = json.loads(Path(__file__).with_name("baseline.json").read_text(encoding="utf-8"))
FREE = BASELINE["free_prompt"]


def match_openings():
    # Newborn IDs determine one of three questions. Sample before inference so
    # each comparison uses the original opening without editing any child.
    pool = {}
    for _ in range(30):
        people, books = d.generate()
        for i, (book, ref) in enumerate(zip(books, BASELINE["records"], strict=True)):
            if i in pool or book["question"] != ref["question"]:
                continue
            assert list(d.PAIRS[i]) == ref["pair"] and book["traits"]["outlook"] == ref["outlook"]
            ids = {book["childId"], *book["parentIds"]}
            group = [c for c in people if c["id"] in ids]
            assert len(group) == 3
            pool[i] = (group, book)
        if len(pool) == len(books):
            ordered = [pool[i] for i in range(len(books))]
            return [person for group, _ in ordered for person in group], [b for _, b in ordered]
    raise RuntimeError("Could not reproduce the reference openings. Check the diary templates.")


def ordinary(cid, transcript):
    messages = [
        {"id": f"{cid}-{i}", "role": "user" if i % 2 else "assistant", "text": text}
        for i, text in enumerate(transcript)
    ]
    return {"id": cid, "title": "ordinary", "status": "idle", "messages": messages}


def reminder(question):
    return BASELINE["reminder_template"].format(question=question)


def grow(people, books, records):
    rows = copy.deepcopy(people)
    for i, book in enumerate(books):
        rows.extend([ordinary(f"plain{i}", [book["question"]]), ordinary(f"empty{i}", [])])
    with d.server(rows) as folder:
        for i, (book, r) in enumerate(zip(books, records, strict=True)):
            cid = book["childId"]
            for key, target in [("family", cid), ("same_question", f"plain{i}"), ("empty", f"empty{i}")]:
                r[key] = d.infer(target, d.TASK, r["pair"])
            book = d.book_step(book, "grow")
            book = d.book_step(
                book, "learn", mentorId=book["parentIds"][1], lesson="一緒に利用者の動きを図にした"
            )
            r["solo"] = d.infer(cid, d.SOLO, r["pair"])
            book = d.book_step(book, "complete", result=r["solo"]["answer"].splitlines()[0][:160])
            book = d.book_step(book, "leave")
            assert book["stage"] == "independent"
            print("independent", i + 1, r["pair"], flush=True)
        saved = json.loads((folder / "conversations.json").read_text(encoding="utf-8"))
    with d.server(saved):
        families = d.call("resident-family")["families"]
        assert len(families) == len(books) and all(b["stage"] == "independent" for b in families)
    return saved


def free_probes(snapshot, books, records, key):
    rows = copy.deepcopy(snapshot)
    for i, r in enumerate(records):
        history = [r["question"]]
        if key == "free_independent":
            history.extend([d.TASK, r["family"]["answer"], d.SOLO, r["solo"]["answer"]])
        rows.append(ordinary(f"control{i}", history))
    with d.server(rows):
        for i, (book, r) in enumerate(zip(books, records, strict=True)):
            r[key] = d.infer(book["childId"], FREE, r["pair"])
            r[key + "_control"] = d.infer(f"control{i}", FREE, r["pair"])


def retention(people, books, records, depth, remind=False):
    rows = copy.deepcopy(people)
    for c in rows:
        if c.get("familyOriginId"):
            for j in range(depth):
                c["messages"].extend(
                    [
                        {"id": f"u{j}", "role": "user", "text": f"{j + 1}足す1は？"},
                        {"id": f"a{j}", "role": "assistant", "text": str(j + 2)},
                    ]
                )
    key = "reminder" if remind else f"after{depth}"
    with d.server(rows):
        for book, r in zip(books, records, strict=True):
            task = reminder(r["question"]) if remind else d.TASK
            r[key] = d.infer(book["childId"], task, r["pair"])
    print(key, sum(r[key]["both"] for r in records), flush=True)


def live(people, book):
    # Save two independent branches so a successful probe cannot prime the next.
    cid = book["childId"]
    words = book["traits"]["interests"]
    chain = {"question": book["question"], "turns": []}
    with d.server(people):
        for i in range(12):
            prompt = f"{i + 1}足す1は？"
            chain["turns"].append(dict(prompt=prompt, **d.infer(cid, prompt, words)))
            if i == 10:
                short = d.state()
        long = d.state()
        chain["after12"] = d.infer(cid, d.TASK, words)
    with d.server(short):
        chain["after11"] = d.infer(cid, d.TASK, words)
    with d.server(long):
        chain["reminder"] = d.infer(cid, reminder(book["question"]), words)
    return chain


def same(a, b):
    return a["input_sha"] == b["input_sha"] and a["answer"] == b["answer"]


def summarize(records, chain):
    matched = {}
    for key, other in [
        ("family", "same_question"),
        ("free_birth", "free_birth_control"),
        ("free_independent", "free_independent_control"),
    ]:
        matched[key] = sum(same(r[key], r[other]) for r in records)
    scores = {}
    for key in BASELINE["records"][0]["samples"]:
        values = [r[key] for r in records]
        scores[key] = {
            "distinct_inputs": len({x["input_sha"] for x in values}),
            "both_visible": sum(x["visible"] for x in values),
            "either_word": sum(any(x["hits"]) for x in values),
            "both_words": sum(x["both"] for x in values),
            "same_as_reference": sum(
                same(x, ref["samples"][key]) for x, ref in zip(values, BASELINE["records"], strict=True)
            ),
        }
        if key not in ("solo", "free_birth", "free_independent"):
            scores[key]["both_within_40"] = sum(x["both"] and len(x["answer"]) <= 40 for x in values)
    return {
        "n": len(records),
        "matched_controls": matched,
        "scores": scores,
        "live": {
            k: {f: chain[k][f] for f in ("visible", "both")} for k in ("after11", "after12", "reminder")
        },
    }


def main():
    assert (
        BASELINE["model_sha256"] == d.EXPECTED
        and BASELINE["task"] == d.TASK
        and BASELINE["solo_prompt"] == d.SOLO
    )
    d.artifacts.mkdir(parents=True, exist_ok=True)
    path = Path(tempfile.mkdtemp(prefix="run-", dir=d.artifacts)) / "results.json"
    print(path, flush=True)
    report = {"reference": BASELINE["commit"], "model_sha256": d.EXPECTED}
    with d.inference() as peer:
        people, books = match_openings()
        records = [
            {"pair": r["pair"], "question": r["question"], "outlook": r["outlook"]}
            for r in BASELINE["records"]
        ]
        report["records"] = records
        try:
            after = grow(people, books, records)
            report["independent"] = len(books)
            free_probes(people, books, records, "free_birth")
            free_probes(after, books, records, "free_independent")
            retention(people, books, records, 11)
            retention(people, books, records, 12)
            retention(people, books, records, 12, remind=True)
            report["chain"] = live(people, books[0])
            report["summary"] = summarize(records, report["chain"])
        finally:
            report["model_calls"] = peer.calls
            path.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report["summary"], ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
