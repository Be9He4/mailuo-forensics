"""Compare the pinned CLI and an isolated long-path CLI on owned fixtures."""
import argparse
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import time
import uuid

ROOT = Path(__file__).resolve().parents[1]
FIXED = ROOT / 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe'
KEY = 'LC_SEARCH_LONG_PATH'
OPTIONS = dict(keys=[KEY], codepages=['UTF-8'], match_case=True, search_deleted=True,
               search_empty_space=False, calc_hash=False)


def read(path):
    return json.loads(path.read_text(encoding='utf-8-sig'))


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


@contextmanager
def session(exe, work, name, exit_code=0):
    with (work / f'{name}.stderr').open('xb') as stderr, (work / f'{name}.jsonl').open('x', encoding='utf-8') as trace:
        child = subprocess.Popen([str(exe), 'session', '--jobs', '1'], cwd=work,
                                 env=dict(os.environ, TEMP=str(work), TMP=str(work)),
                                 stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=stderr,
                                 encoding='utf-8')
        completed = False
        try:
            def send(command, **args):
                request = dict(id=str(uuid.uuid4()), command=command, args=args)
                child.stdin.write(json.dumps(request) + '\n')
                child.stdin.flush()
                line = child.stdout.readline()
                assert line, f'No CLI response: {command}'
                response = json.loads(line)
                trace.write(json.dumps(dict(request=request, response=response)) + '\n')
                assert response['id'] == request['id']
                return response

            def call(command, **args):
                response = send(command, **args)
                assert 'result' in response, (command, response)
                return response['result']

            assert call('system get')['session']['protocolVersion'] == 3
            yield send, call
            completed = True
        finally:
            child.stdin.close()
            try:
                code = child.wait(timeout=10)
                if completed:
                    assert code == exit_code, (name, code)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
                raise
            finally:
                child.stdout.close()


def poll(call, search):
    for _ in range(400):
        task = call('tasks get', taskId=search)
        if task is not None and task['status'] not in ('queued', 'running'):
            return task
        time.sleep(.025)
    raise AssertionError('Search task did not reach a terminal state')


def open_fixture(call, directory, source):
    call('cases create', dir=str(directory), name='Synthetic path boundary')
    image = call('images open', path=str(source))['id']
    for _ in range(400):
        if any(x['imageId'] == image and x['indexed'] and not x['stale'] and not x['truncated']
               for x in call('indexes list')):
            return image
        time.sleep(.025)
    raise AssertionError('Fixture index was not published')


def search_paths(exe, work, length, source, mode):
    tag = f'{mode}-{length}'
    # "\\evidence\\<UUID>\\search.db" adds 56 characters.
    directory = work / tag / ('x' * (length - 56 - len(str(work / tag)) - 1))
    with session(exe, work, tag, exit_code=int(mode == 'fixed')) as (send, call):
        image = open_fixture(call, directory, source)
        ordinary = directory / 'evidence' / image / 'search.db'
        assert len(str(ordinary)) == length
        db = Path('\\\\?\\' + str(ordinary)) if sys.platform == 'win32' else ordinary
        assert call('searches records list', evidenceKey=image) == [] and not db.exists()
        search = str(uuid.uuid4())
        if mode == 'fixed':
            response = send('searches create', imageId=image, searchId=search, options=OPTIONS)
            assert 'unable to open database file' in response['error']['message']
            assert not db.exists()
            return dict(mode=mode, databasePathLength=length, sqliteCannotOpen=True)
        elif mode == 'blocked':
            db.mkdir()
        assert call('searches jobs create', imageId=image, searchId=search, options=OPTIONS)['searchId'] == search
        task = poll(call, search)
        if mode == 'blocked':
            assert task['status'] == 'failed' and '创建搜索任务记录失败' in task['error'], task
            later = call('tasks get', taskId=search)
            assert later['status'] == 'failed' and later['error'] == task['error']
            assert call('searches records list', evidenceKey=image) == []
            return dict(mode=mode, databasePathLength=length, failedWithStorageCause=True)
        assert task['status'] == 'success' and db.is_file(), task
        call('cases close')
        call('cases open', dir=str(directory))
        records = call('searches records list', evidenceKey=image)
        assert [r['searchId'] for r in records] == [search]
        page = call('searches records list', evidenceKey=image, searchId=search, limit=10)
        assert int(page['total']) == 1
        hit, = page['items']
        assert (hit['fileName'], int(hit['fileOffset']), int(hit['matchLen'])) == ('known.txt', 7, len(KEY))
    copy = work / f'{tag}-oracle.db'
    copy.write_bytes(db.read_bytes())
    with sqlite3.connect(copy.as_uri() + '?mode=ro&immutable=1', uri=True) as conn:
        assert conn.execute('SELECT search_id,status,total_matches FROM global_search_history').fetchall() == [
            (search, 'success', 1)]
        assert conn.execute('SELECT file_name,file_offset,match_len FROM global_search_hits').fetchall() == [
            ('known.txt', 7, len(KEY))]
    return dict(mode=mode, databasePathLength=length, reopened=True, name='known.txt', offset=7, matches=1)


def cancellation(exe, work):
    source = work / 'cancel-source'
    source.mkdir()
    with (source / 'scan.bin').open('xb') as stream:
        block = b'Z' * (1024 * 1024)
        for _ in range(96):
            stream.write(block)
    with session(exe, work, 'cancel') as (_, call):
        image = open_fixture(call, work / 'cancel-case', source)
        search = str(uuid.uuid4())
        call('searches jobs create', imageId=image, searchId=search, options=OPTIONS)
        call('tasks cancel', taskId=search)
        assert poll(call, search)['status'] == 'cancel'
    return True


def fixtures(work):
    source = work / 'source'
    source.mkdir()
    known = source / 'known.txt'
    expected = f'prefix {KEY}\n'.encode()
    known.write_bytes(expected)
    return source, known, expected


def verify_local(cli):
    work = Path(tempfile.mkdtemp(prefix='lc-search-path-local-', dir=ROOT / '.work')).resolve()
    source, known, expected = fixtures(work)
    mtime = known.stat().st_mtime_ns
    cases = [search_paths(cli, work, 275, source, 'local')]
    cases.append(search_paths(cli, work, 261, source, 'blocked'))
    cancelled = cancellation(cli, work)
    assert known.read_bytes() == expected and known.stat().st_mtime_ns == mtime
    print(json.dumps(dict(passed=True, platform=sys.platform, local=True, cases=cases,
                          cancellation=cancelled, traces=str(work)), ensure_ascii=False))


def main():
    if not __debug__:
        raise SystemExit('Python assertions required')
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('build_receipt', nargs='?', type=Path)
    mode.add_argument('--local-cli', type=Path, help='run owned fixtures against an existing CLI without issuing a Windows receipt')
    args = parser.parse_args()
    if args.local_cli is not None:
        verify_local(args.local_cli.resolve(strict=True))
        return
    if sys.platform != 'win32':
        raise SystemExit('Windows required for the fixed-versus-candidate comparison')
    build = read(args.build_receipt)
    assert build['id'] == 'lc-search-long-path' and build['candidateOnly'] and build['candidateBuilt']
    assert build['patchSha256'] == digest(ROOT / 'third-party/candidate-patches/lc-search-long-path.patch')
    candidate = (ROOT / build['binaryPath']).resolve(strict=True)
    assert candidate.is_relative_to(ROOT / '.work/native-candidates') and candidate.name == FIXED.name
    fixed = {Path(pin['Path']): pin['Hash'].lower()
             for pin in read(ROOT / 'artifacts/csv-0.10.0-baseline-hashes.json')}
    for executable, cli_hash, dll_hash in (
        (FIXED, fixed[FIXED], fixed[FIXED.with_name('dokan2.dll')]),
        (candidate, build['binarySha256'], build['dependencySha256']),
    ):
        assert digest(executable) == cli_hash and digest(executable.with_name('dokan2.dll')) == dll_hash
    work = Path(tempfile.mkdtemp(prefix='lc-search-path-verification-', dir=ROOT / '.work')).resolve()
    source, known, expected = fixtures(work)
    mtime = known.stat().st_mtime_ns
    results = [search_paths(FIXED, work, 261, source, 'fixed')]
    results += [search_paths(candidate, work, length, source, 'candidate') for length in (251, 252, 261, 275)]
    results.append(search_paths(candidate, work, 261, source, 'blocked'))
    cancelled = cancellation(candidate, work)
    assert known.read_bytes() == expected and known.stat().st_mtime_ns == mtime
    receipt = dict(passed=True, candidateOnly=True, candidateSha256=build['binarySha256'],
                   fixedSha256=fixed[FIXED], cases=results, cancellation=cancelled)
    destination = work / 'receipt.json'
    destination.write_text(json.dumps(receipt, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps(dict(receipt=str(destination), **receipt), ensure_ascii=False))


if __name__ == '__main__':
    main()
