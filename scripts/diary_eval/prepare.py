"""Fetch and verify the Linux x86-64 runtime for the optional diary evaluation."""

import platform
import runpy
import tarfile
from pathlib import Path

from diary_effect import EXPECTED

VERSION = "b12925"
ARCHIVE = "881ed101e5d565833075e641a40446b518b02d3cea631306f30f441b6fa791ab"


def prepare():
    if (platform.system(), platform.machine()) != ("Linux", "x86_64"):
        raise SystemExit("This diary evaluation runtime requires Linux x86-64.")
    build = runpy.run_path(str(Path(__file__).resolve().parents[1] / "prepare-local-model.py"))
    if build["VERSION"] != VERSION or build["MODEL"] != EXPECTED:
        raise ValueError("The packaged model or runtime changed. Review the diary baseline first.")
    directory = build["owned_directory"](build["ROOT"] / "artifacts" / "diary-eval" / f"llama-{VERSION}")
    archive = build["download"](
        f"https://github.com/ggml-org/llama.cpp/releases/download/{VERSION}/llama-{VERSION}-bin-ubuntu-x64.tar.gz",
        ARCHIVE,
        24_000_000,
    )
    model = build["download"](build["REGISTRY"] + EXPECTED, EXPECTED, 398_000_000)

    # Install the regular files under their loader names, without unpacking archive links.
    files = {
        "LICENSE": "LICENSE",
        "libllama-common.so.1.1.0": "libllama-common.so.1",
        "libllama.so.1.1.0": "libllama.so.1",
        "libggml-base.so.1.1.1": "libggml-base.so.1",
        "libggml.so.1.1.1": "libggml.so.1",
        "libllama-completion-impl.so": "libllama-completion-impl.so",
    }
    for cpu in [
        "x64",
        "sse42",
        "sandybridge",
        "ivybridge",
        "piledriver",
        "haswell",
        "skylakex",
        "cannonlake",
        "cascadelake",
        "cooperlake",
        "icelake",
        "alderlake",
        "sapphirerapids",
        "zen4",
    ]:
        name = f"libggml-cpu-{cpu}.so"
        files[name] = name
    files["llama-completion"] = "llama-completion"
    pending = {f"llama-{VERSION}/{name}": target for name, target in files.items()}
    with tarfile.open(archive, "r|gz") as package:
        for member in package:
            target = pending.pop(member.name, None)
            if target is None:
                continue
            if not member.isfile():
                raise ValueError(f"Expected a regular runtime component: {member.name}")
            with package.extractfile(member) as content:
                build["install"](
                    content, directory / target, 0o755 if target == "llama-completion" else 0o644
                )
    if pending:
        raise ValueError(f"Missing runtime components: {sorted(pending)}")
    print(directory / "llama-completion")
    print(model)


if __name__ == "__main__":
    prepare()
