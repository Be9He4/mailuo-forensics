"""Run the fixed CLI's discovery, completion and retained-case JSONL protocol."""
import hashlib
import json
import os
import platform
import subprocess
import sys
import tempfile
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe'
CATALOG = ROOT / 'third-party/LovelyCarve/src-tauri/src/cli/commands.toml'


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    if not __debug__:
        raise SystemExit('Protocol verification requires Python assertions')
    cli_sha = sha(CLI)
    pinned = json.loads((ROOT / 'artifacts/csv-0.10.0-baseline-hashes.json').read_text(encoding='utf-8-sig'))
    assert any(Path(row['Path']) == CLI and row['Hash'].lower() == cli_sha for row in pinned)
    work = Path(tempfile.mkdtemp(prefix='lc-protocol-', dir=ROOT / '.work'))
    env = {key: value for key, value in os.environ.items() if not key.upper().startswith('LOVELYCARVE_')}

    def run(args, stdin=None):
        return subprocess.run([str(CLI), *args], input=stdin, capture_output=True, encoding='utf-8',
                              cwd=work, env=env, timeout=30, creationflags=subprocess.CREATE_NO_WINDOW)

    def success(args):
        result = run(args)
        assert result.returncode == 0, f'CLI command failed: {args}'
        return result.stdout

    expected = {row['path']: row.get('ipc') for row in tomllib.loads(CATALOG.read_text(encoding='utf-8'))['command']}
    discovered = json.loads(success(['schema', '--list']))
    assert len(discovered) == len(expected) == 181
    assert {row['command'].removeprefix('lovelycarve-cli '): row['ipcCommand'] for row in discovered} == expected
    schema = json.loads(success(['schema', 'files', 'list']))
    assert schema['ipcCommand'] == 'fs_children_page' and schema['pathResolvesTo'] == 'parentId'
    assert schema['operationId'] == 'files.list' and schema['requestBodyFields']
    assert run(['schema', 'no-such-command']).returncode != 0

    shells = ['bash', 'zsh', 'fish', 'powershell']
    for shell in shells:
        body = success(['complete', shell])
        assert 'complete --' in body
    completions = [line.split('\t', 1)[0] for line in success(['complete', '--', 'files', 're']).splitlines()]
    assert 'read' in completions and all(value.startswith('re') for value in completions)
    assert run(['complete', 'unsupported-shell']).returncode != 0

    case_dir = work / 'case'
    operations = [
        ('create', 'cases create', {'dir': str(case_dir), 'name': 'SYNTHETIC PROTOCOL'}),
        ('before', 'cases get', {}),
        ('lock', 'cases lock', {}),
        ('locked', 'cases get', {}),
        ('unlock', 'cases unlock', {}),
        ('invalid', 'no such command', {}),
        ('after', 'cases get', {}),
        ('close', 'cases close', {}),
        ('closed', 'cases get', {}),
        ('reopen', 'cases open', {'dir': str(case_dir)}),
    ]

    def exchange(requests):
        wire = ''.join(json.dumps(dict(id=key, command=command, args=args)) + '\n'
                       for key, command, args in requests)
        result = run(['session', '--jobs', '1'], wire)
        replies = [json.loads(line) for line in result.stdout.splitlines() if line.strip()]
        assert [reply['id'] for reply in replies] == [request[0] for request in requests]
        return result.returncode, {reply['id']: reply for reply in replies}

    exit_code, replies = exchange(operations)
    assert exit_code != 0 and 'error' in replies['invalid']
    assert all('result' in reply for key, reply in replies.items() if key != 'invalid')
    case_id = replies['create']['result']['id']
    assert all(replies[key]['result']['id'] == case_id for key in ['before', 'locked', 'after', 'reopen'])
    assert replies['locked']['result']['locked'] is True
    assert replies['after']['result']['locked'] is False
    assert replies['closed']['result'] is None
    exit_code, reopened = exchange([('open', 'cases open', {'dir': str(case_dir)}), ('get', 'cases get', {})])
    assert exit_code == 0 and reopened['get']['result']['id'] == case_id
    assert sha(CLI) == cli_sha

    result = dict(
        format='scenario-receipt-v1', passed=True, kind='lc-cli-protocol',
        scenarios=[dict(id='P0-02-LC-CLI-PROTOCOL', sampleSha256=sha(CATALOG),
                        environment=dict(platform=sys.platform, build=platform.version(), mode='fixed-cli-protocol'),
                        target=dict(kind='baseline', id='lovelycarve-cli', sha256=cli_sha), passed=True)],
        inputs=[dict(path=path.relative_to(ROOT).as_posix(), sha256=sha(path)) for path in (CLI, CATALOG)],
        schema=dict(commands=len(discovered), ipcAndTargetsVerified=True, unknownCommandRejected=True),
        complete=dict(shells=shells, prefixVerified=True, unsupportedShellRejected=True),
        session=dict(requests=len(operations)+2, idsCorrelated=True, retainedCase=True, lockRoundTrip=True,
                     errorThenSuccess=True, explicitCloseAndReopen=True, eofReleasedCase=True),
    )
    (ROOT / 'artifacts/p0-02-lc-protocol.json').write_text(json.dumps(result, indent=2), encoding='utf-8')
    print(json.dumps(dict(passed=True, schemaCommands=len(discovered), completionShells=len(shells),
                          sessionRequests=len(operations)+2)))


if __name__ == '__main__':
    main()
