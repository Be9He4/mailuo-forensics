"""Read-only pinned-source inventory review; never upgrades runtime acceptance from symbol counts."""
from pathlib import Path
import json
import re
import hashlib

ROOT = Path(__file__).resolve().parents[1]

def main():
    baseline = json.loads((ROOT / 'baseline.lock.json').read_text(encoding='utf-8'))
    capabilities = json.loads((ROOT / 'docs/generated/capabilities.json').read_text(encoding='utf-8'))
    symbols = re.findall(r'^\s+(commands::[\w:]+),', (ROOT / 'third-party/LovelyCarve/src-tauri/src/lib.rs').read_text(encoding='utf-8'), re.M)
    assert {c['symbol'] for c in capabilities} == set(symbols)
    assert len(capabilities) == baseline['counts']['lcRegistered'] == 153
    entries = []
    for c in capabilities:
        entries.append({'id': c['id'], 'entry': c['commands'], 'implementation': c['symbol'], 'source': 'third-party/LovelyCarve/src-tauri/src/lib.rs', 'status': 'inventoried', 'evidence': 'docs/generated/capabilities.json; artifacts/patch-0.9.1-verification.json', 'gap': 'No individual full-format/runtime acceptance implied by this inventory; see versioned implementation records and BITLOCKER-COMPATIBILITY.md for accepted subsets.'})
    wi = []
    for file in sorted((ROOT / 'third-party/LovelyWinInspect/src').rglob('*.rs')):
        if file.parent.name == 'collect' or file.name in {'actions.rs', 'analysis.rs', 'report.rs', 'model.rs'}:
            for index, line in enumerate(file.read_text(encoding='utf-8').splitlines(), 1):
                match = re.match(r'^pub(?:\([^)]*\))?\s+(?:async\s+)?fn\s+(\w+)', line)
                if match:
                    symbol = match[1]
                    entry = {'id': f'WI-PUB-{len(wi)+1:03}', 'entry': symbol, 'implementation': str(file.relative_to(ROOT)).replace('\\', '/'), 'line': index, 'status': 'inventoried', 'evidence': 'docs/generated/wi-public-functions.json; docs/IMPLEMENTATION-0.9.0.md', 'gap': 'Two saved current-host collection runs verify the aggregate path only. Per-item permissions, native GUI actions, real EVTX and other Windows environments are not individually accepted.'}
                    wi.append(entry)
    generated_wi = json.loads((ROOT / 'docs/generated/wi-public-functions.json').read_text(encoding='utf-8'))
    assert {(e['implementation'].removeprefix('third-party/LovelyWinInspect/'), e['entry']) for e in wi} == {(e['file'], e['symbol']) for e in generated_wi}
    native = json.loads((ROOT / 'docs/generated/lc-native-cli.json').read_text(encoding='utf-8'))
    extensions = json.loads((ROOT / 'docs/generated/local-cli-extensions.json').read_text(encoding='utf-8'))
    for kind, values in [('LC-NATIVE', native), ('LC-EXT', extensions)]:
        for index, value in enumerate(values, 1):
            entries.append({'id': f'{kind}-{index:03}', 'entry': value['path'], 'implementation': 'third-party/LovelyCarve/src-tauri/src/cli/commands.toml', 'status': 'inventoried', 'evidence': 'docs/generated/lc-native-cli.json; docs/generated/local-cli-extensions.json', 'gap': 'Catalog presence only; command-specific runtime acceptance remains scoped to versioned verification records.'})
    entries.extend(wi)
    result = {'version': '0.9.1', 'date': '2026-10-28', 'inventoryMatchesCurrentPinnedSources': True, 'baselineSha256': hashlib.sha256((ROOT / 'baseline.lock.json').read_bytes()).hexdigest(), 'counts': {'lcRegistered': len(capabilities), 'wiPublicFunctions': len(wi), 'nativeCli': len(native), 'localExtensions': len(extensions)}, 'acceptanceRule': 'inventoried is not synthetic-verified or current-host-accepted; no all-capabilities completion claim', 'entries': entries}
    (ROOT / 'docs/generated/p0-p1-review-0.9.1.json').write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    (ROOT / 'artifacts/p0-p1-0.9.1-review.json').write_text(json.dumps({k: v for k, v in result.items() if k != 'entries'}, indent=2), encoding='utf-8')
    print(json.dumps(result['counts']))

if __name__ == '__main__':
    main()
