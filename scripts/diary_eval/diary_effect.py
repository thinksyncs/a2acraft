"""Synthetic diary households and local inference through the app's HTTP endpoints."""

import hashlib
import json
import os
import re
import subprocess
import tempfile
import threading
import time
import uuid
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener

EXPECTED = "c5396e06af294bd101b30dce59131a76d2b773e76950acc870eda801d3ab0515"
PAIRS = [
    ("図書館", "ロッカー"),
    ("農園", "ドローン"),
    ("雨水", "花壇"),
    ("自転車", "発電機"),
    ("郵便局", "絵本"),
    ("温泉", "温室"),
    ("路面電車", "朝市"),
    ("水族館", "望遠鏡"),
]
TASK = "最初に出た二つの言葉を両方使い、村で試せる案を一つだけ、40字以内で書いて。"
SOLO = "その案の一番小さな試作品を、どう作るか一文で教えて。"
MODEL = "diary-test:qwen-0.5b"
http = build_opener(ProxyHandler({}))

root = Path(__file__).resolve().parents[2]
artifacts = root / "artifacts" / "diary-eval"
exe = artifacts / "llama-b12925" / "llama-completion"
model = root / "artifacts" / "local-model-downloads" / EXPECTED
origin = None
peer = None


@contextmanager
def inference(*, fixture=False):
    """Start a private local peer. Only one test server is active at a time."""
    global peer
    if not fixture:
        if not exe.is_file() or not model.is_file():
            raise SystemExit("Run python3 scripts/diary_eval/prepare.py first.")
        with model.open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != EXPECTED:
                raise ValueError("Unexpected Qwen weights")
    with HTTPServer(("127.0.0.1", 0), LocalPeer) as peer:
        peer.calls = 0
        worker = threading.Thread(target=peer.serve_forever, daemon=True)
        worker.start()
        try:
            yield peer
        finally:
            peer.shutdown()
            worker.join()


def call(path, body=None):
    req = Request(
        origin + "/api/" + path,
        headers={"Content-Type": "application/json", "X-Chat-UI": "1"},
        data=json.dumps(body).encode() if body is not None else None,
    )
    try:
        with http.open(req, timeout=200) as r:
            return json.load(r)
    except HTTPError as e:
        raise RuntimeError((path, e.code, e.read()[:400])) from e


def complete(messages):
    # Match short-prompt ChatML and decode settings in local-bundled.mjs.
    text = (
        "".join(
            "<|im_start|>"
            + m["role"]
            + "\n"
            + m["content"].replace("<|", "＜|").replace("\0", "�")
            + "<|im_end|>\n"
            for m in messages
        )
        + "<|im_start|>assistant\n"
    )
    assert len(text.encode()) <= 30 * 1024
    ctx = max(2048, ((len(text.encode()) + 512 + 64 + 1023) // 1024) * 1024)
    args = [
        str(exe),
        "--offline",
        "--device",
        "none",
        "-ngl",
        "0",
        "--no-conversation",
        "--no-display-prompt",
        "--no-escape",
        "--color",
        "off",
        "--no-warmup",
        "--no-perf",
        "-t",
        "4",
        "-c",
        str(ctx),
        "-n",
        "512",
        "--temp",
        "0",
        "-m",
        str(model),
        "-f",
        "/dev/stdin",
    ]
    out = subprocess.run(
        args,
        input=(text + "\n").encode(),
        capture_output=True,
        check=False,
        timeout=180,
        env={"LANG": "C", "LC_ALL": "C"},
    )
    if out.returncode:
        raise RuntimeError(out.stderr[-500:])
    answer = re.sub(r"\s*\[end of text\]\s*$", "", out.stdout.decode()).strip()
    assert answer
    return answer


class LocalPeer(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send(self, data):
        raw = json.dumps(data).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        assert self.path == "/api/tags"
        self.send({"models": [{"name": MODEL}]})

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        assert body["model"] == MODEL + ":local"
        if self.path == "/api/show":
            return self.send({"details": {"format": "gguf"}, "capabilities": ["completion"]})
        assert self.path == "/api/chat" and body["stream"] is False
        messages = body["messages"]
        self.server.last = messages
        self.server.calls += 1
        self.send({"done": True, "message": {"role": "assistant", "content": complete(messages)}})


@contextmanager
def server(rows, *, parent_fixture=False):
    global origin
    with tempfile.TemporaryDirectory(prefix="diary-eval-") as tmp:
        folder = Path(tmp)
        (folder / "conversations.json").write_text(json.dumps(rows))
        (folder / "resident-twin.json").write_text(
            json.dumps(
                {
                    "version": 1,
                    "revision": 1,
                    "enabled": False,
                    "sourceMode": "selected",
                    "sourceIds": [],
                    "locale": "ja",
                }
            )
        )
        # Use a private ephemeral loopback port following test/local-inference.test.mjs.
        pre = folder / "fixture.mjs"
        pre.write_text(
            f"""import http from 'node:http';
const req=http.request;
http.request=function(opts,...args){{
  if(opts.hostname==='127.0.0.1' && opts.port===11434) opts={{...opts,port:{peer.server_port}}};
  return req.call(this,opts,...args);
}};"""
        )
        node = ["node", "--import", str(pre)]
        if parent_fixture:
            node.extend(["--import", str(root / "test/fixtures/parent-gpt.mjs")])
        proc = subprocess.Popen(
            [*node, "server.mjs"],
            cwd=root,
            stdout=subprocess.PIPE,
            text=True,
            env={
                "PATH": os.environ["PATH"],
                "PORT": "0",
                "HOME": tmp,
                "CHAT_UI_DATA_DIR": tmp,
                "CODEX_BIN": str(root / "test/fake-codex.mjs"),
                **({"A2ACRAFT_OPENAI_API_KEY": "sk-synthetic-parent"} if parent_fixture else {}),
            },
        )
        try:
            for line in proc.stdout:
                match = re.search(r"http://127[.]0[.]0[.]1:\d+", line)
                if match:
                    origin = match[0]
                    break
            else:
                raise RuntimeError("startup")
            assert call("state")["executionMode"] == "local"
            assert not call("state")["residentTwin"]["enabled"]
            yield folder
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=20)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
            proc.stdout.close()


def state():
    return call("state")["conversations"]


def book_step(book, action, **values):
    result = call(
        "resident-family", dict(id=book["id"], revision=book["revision"], action=action, **values)
    )
    return next(x for x in result["families"] if x["id"] == book["id"])


def generate(pairs=PAIRS):
    before = peer.calls
    parents = []
    for i, pair in enumerate(pairs):
        for j, w in enumerate(pair):
            id = f"p{i}-{j}"
            parents.append(
                {
                    "id": id,
                    "title": id,
                    "status": "completed",
                    "messages": [
                        {
                            "id": "src-" + id,
                            "role": "user",
                            "text": f"{w}について調べている。非共有のメモ{i}。",
                        }
                    ],
                }
            )
    books = []
    with server(parents):
        for i, pair in enumerate(pairs):
            ids = [f"p{i}-0", f"p{i}-1"]
            result = call(
                "resident-family",
                {
                    "action": "propose",
                    "parentIds": ids,
                    "promise": "村で暮らしやすくする",
                    "locale": "ja",
                },
            )
            book = next(b for b in result["families"] if b["parentIds"] == ids)
            book = book_step(book, "accept", actorId=ids[1])
            for j, word in enumerate(pair):
                option = next(v for v in book["options"] if word in v["excerpt"])
                book = book_step(
                    book,
                    "write",
                    actorId=ids[j],
                    messageId=option["messageId"],
                    digest=option["digest"],
                    focus=word,
                    skill=["research", "design"][j],
                )
            book = book_step(book, "birth")
            assert book["stage"] == "infant" and all(w in book["question"] for w in pair)
            books.append(book)
        assert peer.calls == before
        return state(), books


def infer(cid, task, words):
    before = peer.calls
    start = time.monotonic()
    call("local/send", {"id": cid, "model": MODEL, "text": task, "requestId": str(uuid.uuid4())})
    rows = state()
    chat = next(c for c in rows if c["id"] == cid)
    assert (
        chat["status"] == "completed"
        and chat["messages"][-1]["origin"] == "local-ai"
        and peer.calls == before + 1
    )
    text = chat["messages"][-1]["text"]
    request = json.dumps(peer.last, ensure_ascii=False, sort_keys=True)
    assert "非共有" not in request
    return {
        "input_sha": hashlib.sha256(request.encode()).hexdigest(),
        "visible": all(w in request for w in words),
        "hits": [w in text for w in words],
        "both": all(w in text for w in words),
        "elapsed": round(time.monotonic() - start, 2),
        "answer": text,
    }
