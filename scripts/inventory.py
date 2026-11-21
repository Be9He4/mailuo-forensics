"""Generate baseline inventories from checked-out fixed upstream source, never from README counts."""
from pathlib import Path
import hashlib
import json
import re
import subprocess
import tomllib
from upstream_patches import verify_patches

ROOT = Path(__file__).resolve().parents[1]
REFS = {"LovelyCarve": "cf727b2bb09002e2513762cf3989cd3bccf0d8f8", "LovelyWinInspect": "525087c48a96967705936ed2de3c736385e69931"}

def git(path, *args):
    return subprocess.check_output(["git", "-C", str(path), *args], text=True, encoding="utf-8").strip()

def main():
    patches = json.loads((ROOT / 'baseline.lock.json').read_text(encoding='utf-8')).get('localPatches', [])
    baseline = {"schemaVersion": "1.0.0", "sources": [], "verification": "source-inventory-only"}
    if patches:
        baseline['localPatches'] = patches
    for name, expected in REFS.items():
        source = ROOT / "third-party" / name
        actual = git(source, "rev-parse", "HEAD")
        if actual != expected:
            raise SystemExit(f"{name}: baseline mismatch {actual}")
        verify_patches({'name': name, 'commit': expected}, patches)
        files = ["LICENSE", "README.md", "Cargo.toml", "Cargo.lock"] if name == "LovelyWinInspect" else ["LICENSE", "src-tauri/Cargo.toml", "src-tauri/Cargo.lock", "src-tauri/src/lib.rs", "src-tauri/src/cli/commands.toml", "bun.lock"]
        # Canonical Git blobs do not change with Windows core.autocrlf checkout conversion.
        hashes = {file: hashlib.sha256(subprocess.check_output(['git', '-C', str(source), 'show', f'HEAD:{file}'])).hexdigest() for file in files if (source / file).is_file()}
        item = {"name": name, "repository": f"https://github.com/LovelyTeams/{name}.git", "commit": actual, "license": "AGPL-3.0-only", "files": hashes}
        if name == "LovelyCarve":
            plugin = git(source, "ls-tree", "HEAD", "plugins").split()[2]
            item["pluginsCommit"] = plugin
            if git(source / "plugins", "rev-parse", "HEAD") != plugin:
                raise SystemExit("Plugin gitlink mismatch")
        baseline["sources"].append(item)
    lc = ROOT / "third-party/LovelyCarve"
    catalog = tomllib.loads(git(lc, 'show', 'HEAD:src-tauri/src/cli/commands.toml'))
    current_catalog = tomllib.loads((lc / "src-tauri/src/cli/commands.toml").read_text(encoding="utf-8"))
    symbols = re.findall(r"^\s+(commands::[\w:]+),", git(lc, 'show', 'HEAD:src-tauri/src/lib.rs'), re.M)
    superseded = {item["ipc"]: item["by"] for item in catalog["superseded"]}
    capabilities = []
    for index, symbol in enumerate(symbols, 1):
        method = symbol.split("::")[-1]
        mapped = [item for item in catalog["command"] if item.get("ipc") == method]
        paths = [item["path"] for item in mapped] or ([superseded[method]] if method in superseded else [])
        if not paths:
            raise SystemExit(f"No mapping: {symbol}")
        capabilities.append({"id": f"LC-{index:03}", "domain": symbol.split("::")[1], "symbol": symbol, "commands": paths, "summary": mapped[0].get("summary", "") if mapped else "CLI 已合并入口，待验证等价性", "state": "inventoried", "upstream": REFS["LovelyCarve"]})
    wi = ROOT / "third-party/LovelyWinInspect"
    wi_items = []
    for file in sorted((wi / "src").rglob("*.rs")):
        if file.parent.name == "collect" or file.name in {"actions.rs", "analysis.rs", "report.rs", "model.rs"}:
            for method in re.findall(r"^pub(?:\([^)]*\))?\s+(?:async\s+)?fn\s+(\w+)", file.read_text(encoding="utf-8"), re.M):
                wi_items.append({"file": file.relative_to(wi).as_posix(), "symbol": method, "state": "inventoried"})
    native = [{"path": item["path"], "summary": item.get("summary", ""), "state": "inventoried"} for item in catalog["command"] if "ipc" not in item]
    baseline["counts"] = {"lcRegistered": len(symbols), "lcCliEntries": len(catalog["command"]), "lcNativeCli": len(native), "lcSuperseded": len(superseded), "wiPublicFunctions": len(wi_items)}
    original_paths = {item['path'] for item in catalog['command']}
    extensions = [{'path': item['path'], 'summary': item.get('summary', ''), 'state': 'local-extension'} for item in current_catalog['command'] if item['path'] not in original_paths]
    if extensions:
        baseline['localExtensions'] = [{'source': 'LovelyCarve', 'commands': [item['path'] for item in extensions], 'baselineCliEntries': len(catalog['command']), 'patchedCliEntries': len(current_catalog['command'])}]
    output = ROOT / "docs/generated"
    output.mkdir(parents=True, exist_ok=True)
    for file, data in [(ROOT / "baseline.lock.json", baseline), (output / "capabilities.json", capabilities), (output / "lc-native-cli.json", native), (output / "local-cli-extensions.json", extensions), (output / "wi-public-functions.json", wi_items)]:
        file.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(baseline["counts"], ensure_ascii=False))

if __name__ == "__main__":
    main()
