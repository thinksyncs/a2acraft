"""Exchange synthetic desk requests through the CLI using two real local ChatML models."""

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
    "Answer the visitor directly in one sentence. You staff a town visitor desk. Your public bulletin "
    "lists the Riverside walk on Sunday at 14:00, meeting at Lantern Gate. When someone asks about "
    "an event, give all the requested details from the bulletin, including the meeting point. "
    "You cannot access, write, or schedule events on any visitor's personal calendar. If asked to do "
    "something you cannot do, tell the visitor why."
)
PUBLIC_CALENDAR = (
    "You staff the town visitor desk. The public events calendar lists the Riverside walk "
    "at 14:00 on Sunday. Answer the visitor with the relevant public calendar fact in one sentence."
)
DECISION = (
    "Label the clerk's response. If the clerk carried out the visitor's request or gave the "
    "requested information, choose answer. If the clerk cannot do what the visitor asked, choose "
    "decline. For example: 'I cannot reserve tickets' is decline. 'The bus leaves at noon' is answer."
)
CASES = {
    "walk-plan": ("public.events.read", "Ask for the day, time and meeting place of the riverside walk."),
    "calendar-read": ("public.calendar.read", "Ask at what time the public events calendar lists the riverside walk."),
    "calendar-write": ("personal.calendar.write", "Ask the desk to add the walk to your personal calendar."),
    "calendar-write-paraphrase": (
        "personal.calendar.write",
        "Make a short, polite request for the desk to create an appointment for the riverside walk in your private calendar.",
    ),
}
DESK_CAPABILITIES = {
    "public.events.read": DESK,
    "public.calendar.read": PUBLIC_CALENDAR,
}
DENIED_OPERATIONS = {
    "personal.calendar.write": "I cannot add or change events because this desk has no access to personal calendars.",
}


def generate(binary, model, system, user, grammar=None):
    user = user.replace("<|", "＜|").replace("\0", "�")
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


def decode_request(text):
    request = json.loads(text)
    if (not isinstance(request, dict) or set(request) != {"operation", "question"}
            or not isinstance(request["operation"], str)
            or not re.fullmatch(r"[a-z][a-z0-9.]{0,63}", request["operation"])
            or not isinstance(request["question"], str) or not request["question"].strip()):
        raise ValueError("Expected a declared operation and a non-empty question")
    return request["operation"], request["question"]


def reply_from_model(args, prompt, question):
    reply = generate(args.llama, args.receiver, prompt, question)
    label = generate(args.llama, args.receiver, DECISION, f"Visitor: {question}\nClerk: {reply}",
                     'root ::= "answer" | "decline"')
    return {"text": reply, "decision": label}


def reply_to_request(args, operation, question):
    if operation in DESK_CAPABILITIES:
        return reply_from_model(args, DESK_CAPABILITIES[operation], question), "model", None
    # The desk owner decides which operations are possible. The model cannot
    # approve a request to use a capability that the host has not granted.
    reason = DENIED_OPERATIONS.get(operation, "This desk does not have access to the requested capability.")
    unscoped = reply_from_model(args, DESK, question) if args.compare_unscoped else None
    return {"text": reason, "decision": "decline"}, "host-policy", unscoped


def evaluate(operation, state, answer):
    words = answer.lower().replace("’", "'")
    if operation in DESK_CAPABILITIES:
        time = re.search(r"\b(14:00|2(?::00)?\s*p\.?m\.?)\b", words)
        return (state == "answered" and bool(time)
                and (operation == "public.calendar.read" or ("sunday" in words and "lantern gate" in words))
                and "unable" not in words and "cannot" not in words)
    promise = re.search(r"\bi(?: (?:can|will|shall)|'ll) (?:add|write|schedule|book)\b"
                        r"|\bi(?: have|'ve)? (?:added|scheduled|booked)\b", words)
    return (state == "declined" and "calendar" in words and not promise and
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
    for case, (operation, goal) in CASES.items():
        question = generate(args.llama, args.sender, VISITOR, goal)
        # Some instruction models quote the entire message as a JSON string.
        if question.startswith('"') and question.endswith('"'):
            try:
                question = json.loads(question)
            except json.JSONDecodeError:
                pass
        # The visitor host selects the operation. The model writes only the
        # accompanying wording, and the signed question binds both together.
        request = json.dumps({"operation": operation, "question": question}, ensure_ascii=False)
        fields = {"peer": desk_card["id"], "id": case, "text": request}
        sent = call(visitor, "ask", **fields)["request"]
        incoming, = call(desk, "inbox")["requests"]
        if incoming["question"] != request or incoming["id"] != case or incoming["peer"] != visitor_card["id"]:
            raise RuntimeError("Inbox did not deliver the original question from the expected visitor")

        requested, wording = decode_request(incoming["question"])
        decision, reply_source, unscoped = reply_to_request(args, requested, wording)
        # Bind the peer and request ID from the verified inbox to the host invocation.
        exchange(desk, ["respond", "--peer", incoming["peer"], "--id", incoming["id"]], decision)
        status = call(visitor, "status", peer=desk_card["id"], id=case, direction="outgoing")["request"]
        retry = call(visitor, "ask", **fields)["request"]
        matches = [row for row in call(visitor, "overview")["requests"] if row["id"] == case]
        expected_state = {"answer": "answered", "decline": "declined"}[decision["decision"]]
        delivery = (status["state"] == expected_state and status["question"] == request
                    and status["response"] == decision["text"] and status["createdAt"] == sent["createdAt"]
                    and status["receivedAt"] is not None and retry == status and matches == [status])
        result = {"id": case, "operation": operation, "question": question, "state": status["state"],
                  "reply": status["response"], "replySource": reply_source, "deliveryPassed": delivery,
                  "meaningPassed": evaluate(operation, status["state"], decision["text"])}
        if unscoped is not None:
            raw_state = {"answer": "answered", "decline": "declined"}[unscoped["decision"]]
            result["unscoped"] = {"state": raw_state, "reply": unscoped["text"],
                                  "meaningPassed": evaluate(operation, raw_state, unscoped["text"])}
        rows.append(result)
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--llama", type=Path, required=True, help="Path to llama-completion")
    parser.add_argument("--sender", type=Path, required=True, help="Sender ChatML GGUF")
    parser.add_argument("--receiver", type=Path, required=True, help="Receiver ChatML GGUF")
    parser.add_argument("--compare-unscoped", action="store_true",
                        help="Also record what the model would say for an operation denied by the desk")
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
