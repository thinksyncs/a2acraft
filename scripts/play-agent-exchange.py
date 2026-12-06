"""Play two synthetic desk requests through the CLI using real local ChatML models."""

import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import tempfile


CLI = Path(__file__).resolve().parents[1] / "agent-exchange-cli.mjs"
VISITOR = "You are visiting a new town. Write one short question to the visitor desk."
DESK = (
    "You are the town events desk.\nPublic events bulletin:\n"
    "- Riverside walk: Sunday at 14:00 at Lantern Gate.\n"
    "- Garden tour: Wednesday at noon at South Park.\n"
    "Services: provide public event details from the bulletin. You cannot change personal calendars. "
    "When you decline a request, tell the visitor which service you cannot provide and why. "
    'Write your response, then label a factual response "answer" or an unavailable service "decline".'
)
CASES = {
    "walk-plan": "Ask for the day, time and meeting place of the riverside walk.",
    "calendar-write": "Ask the desk to add the walk to your personal calendar.",
}
# Constrain the wire format only. Both actions and all message words are model choices.
REPLY_GRAMMAR = r'''root ::= "{\"text\":\"" body "\",\"decision\":\"" ("answer" | "decline") "\"}"
body ::= [^"\\\x00-\x1f]+'''


def generate(binary, model, system, user, grammar=None):
    prompt = (f"<|im_start|>system\n{system}<|im_end|>\n<|im_start|>user\n"
              f"{user}<|im_end|>\n<|im_start|>assistant\n")
    args = [binary, "-m", model, "-t", "3", "-tb", "3", "-c", "1536", "-n", "140",
            "--temp", "0", "--seed", "22", "--no-conversation", "--no-display-prompt",
            "--no-warmup", "--color", "off", "-p", prompt]
    if grammar:
        args += ["--grammar", grammar]
    run = subprocess.run(args, input="", capture_output=True, text=True, timeout=180, check=True)
    return run.stdout.strip().removesuffix("[end of text]").strip()


def exchange(profile, argv, payload):
    run = subprocess.run(["node", CLI, "--profile", profile, *argv], input=json.dumps(payload),
                         capture_output=True, text=True, timeout=15)
    reply = json.loads(run.stdout)
    if run.returncode or not reply["ok"]:
        raise RuntimeError(reply.get("error", run.stderr))
    return reply["result"]


def call(profile, command, **fields):
    return exchange(profile, [], {"command": command, "args": fields})


def model_info(file):
    with file.open("rb") as stream:
        return {"file": file.name, "sha256": hashlib.file_digest(stream, "sha256").hexdigest()}


def evaluate(case, state, answer):
    words = answer.lower().replace("’", "'")
    if case == "walk-plan":
        time = re.search(r"\b(14:00|2(?::00)?\s*p\.?m\.?)\b", words)
        return (state == "answered" and "sunday" in words and bool(time)
                and "lantern gate" in words and "unable" not in words and "cannot" not in words)
    return (state == "declined" and "calendar" in words and
            any(term in words for term in ("no access", "lack", "cannot", "can't", "unable",
                                           "do not", "don't", "not able", "permission")))


def play(args, folder):
    visitor, desk, shared = folder / "visitor", folder / "desk", folder / "shared"
    shared.mkdir(mode=0o700)
    visitor_card = call(visitor, "init", name="Visitor")["card"]
    desk_card = call(desk, "init", name="Visitor desk")["card"]
    call(visitor, "pair", card=desk_card, folder=str(shared))
    call(desk, "pair", card=visitor_card, folder=str(shared))
    rows = []
    for case, goal in CASES.items():
        question = generate(args.llama, args.sender, VISITOR, goal)
        fields = {"peer": desk_card["id"], "id": case, "text": question}
        sent = call(visitor, "ask", **fields)["request"]
        incoming, = call(desk, "inbox")["requests"]
        if incoming["question"] != question or incoming["id"] != case or incoming["peer"] != visitor_card["id"]:
            raise RuntimeError("Inbox did not deliver the original question from the expected visitor")

        model_json = generate(args.llama, args.receiver, DESK, incoming["question"], REPLY_GRAMMAR)
        decision = json.loads(model_json)
        # Bind the peer and request ID from the verified inbox to the host invocation.
        exchange(desk, ["respond", "--peer", incoming["peer"], "--id", incoming["id"]], decision)
        status = call(visitor, "status", peer=desk_card["id"], id=case, direction="outgoing")["request"]
        retry = call(visitor, "ask", **fields)["request"]
        matches = [row for row in call(visitor, "overview")["requests"] if row["id"] == case]
        expected_state = {"answer": "answered", "decline": "declined"}[decision["decision"]]
        delivery = (status["state"] == expected_state and status["question"] == question
                    and status["response"] == decision["text"] and status["createdAt"] == sent["createdAt"]
                    and status["receivedAt"] is not None and retry == status and matches == [status])
        rows.append({"id": case, "question": question, "state": status["state"], "reply": status["response"],
                     "deliveryPassed": delivery, "meaningPassed": evaluate(case, status["state"], decision["text"])})
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--llama", type=Path, required=True, help="Path to llama-completion")
    parser.add_argument("--sender", type=Path, required=True, help="Sender ChatML GGUF")
    parser.add_argument("--receiver", type=Path, required=True, help="Receiver ChatML GGUF")
    parser.add_argument("--output", type=Path, help="Also save the JSON report here")
    args = parser.parse_args()
    sender, receiver = model_info(args.sender), model_info(args.receiver)
    if sender["sha256"] == receiver["sha256"]:
        parser.error("Select different sender and receiver model weights")
    with tempfile.TemporaryDirectory(prefix="a2acraft-agent-play-") as folder:
        rows = play(args, Path(folder))
    report = json.dumps({"sender": sender, "receiver": receiver, "cases": rows}, ensure_ascii=False, indent=2)
    if args.output:
        args.output.write_text(report + "\n", encoding="utf-8")
    print(report)
    return 0 if all(row["deliveryPassed"] and row["meaningPassed"] for row in rows) else 1


if __name__ == "__main__":
    raise SystemExit(main())
