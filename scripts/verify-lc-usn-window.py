"""Verify sparse V3 USN and reproduce the fixed CLI's hidden read-window boundary."""
import argparse
import hashlib
import json
import os
import platform
import runpy
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

import pytsk3

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / 'third-party/LovelyCarve/src-tauri/target/debug/lovelycarve-cli.exe'
GENERATOR = ROOT / 'scripts/make-lc-forensic-fixtures.py'
WINDOW = 64 * 1024 * 1024
SECTOR = 512


def sha(path):
    with path.open('rb') as handle:
        return hashlib.file_digest(handle, 'sha256').hexdigest()


def make_v3(name, offset, seconds):
    encoded = name.encode('utf-16-le')
    length = (76 + len(encoded) + 7) & ~7
    timestamp = (11_644_473_600 + seconds) * 10_000_000
    head = struct.pack('<IHH6QIIIIHH', length, 3, 0, (3 << 48) | 65, 0, (1 << 48) | 5, 0,
                       offset, timestamp, 0x100, 0, 0, 32, len(encoded), 76)
    return (head + encoded).ljust(length, b'\0')


def sized_bytes(value, signed=False):
    count = max(1, (value.bit_length() + 7 + signed) // 8)
    return value.to_bytes(count, 'little', signed=signed)


def make_nonresident_journal(path, template, sparse_clusters, allocated_clusters, payloads, helpers):
    disk = bytearray(template)
    assert len(template) % SECTOR == 0
    mft = struct.unpack_from('<Q', disk, 48)[0] * SECTOR
    lcn = len(template) // SECTOR
    record = helpers['get_record'](disk, mft, 24)
    attrs = [value for kind, value in helpers['attributes'](record) if kind != 0x80]
    physical = sized_bytes(lcn, signed=True)
    clusters = sized_bytes(allocated_clusters)
    runlist = bytes((len(physical) * 16 + len(clusters),)) + clusters + physical + b'\0'
    if sparse_clusters:
        holes = sized_bytes(sparse_clusters)
        runlist = bytes((len(holes),)) + holes + runlist
    name = '$J'.encode('utf-16-le')
    flags = 0x8000 if sparse_clusters else 0
    name_offset = 72 if sparse_clusters else 64
    run_offset = helpers['align'](name_offset + len(name))
    size = helpers['align'](run_offset + len(runlist))
    total_clusters = sparse_clusters + allocated_clusters
    logical_bytes = total_clusters * SECTOR
    allocation = logical_bytes if sparse_clusters else allocated_clusters * SECTOR
    attribute = bytearray(struct.pack('<IIBBHHHQQHHIQQQ', 0x80, size, 1, len(name) // 2,
                                     name_offset, flags, 4, 0, total_clusters - 1, run_offset,
                                     0, 0, allocation, logical_bytes, logical_bytes))
    if sparse_clusters:
        attribute.extend(struct.pack('<Q', allocated_clusters * SECTOR))
    attribute.extend(name)
    attribute = attribute.ljust(run_offset, b'\0') + runlist
    attrs.append(attribute.ljust(size, b'\0'))
    helpers['put_record'](disk, mft, 24, record, attrs)

    # Extend only this invented image for the appended run and a backup boot sector.
    struct.pack_into('<Q', disk, 40, lcn + allocated_clusters)
    with path.open('xb') as output:
        output.write(disk)
        output.seek((lcn + allocated_clusters) * SECTOR)
        output.write(disk[:SECTOR])
        for offset, content in payloads:
            assert 0 <= offset and offset + len(content) <= allocated_clusters * SECTOR
            output.seek(len(template) + offset)
            output.write(content)

    filesystem = pytsk3.FS_Info(pytsk3.Img_Info(str(path)))
    entry = filesystem.open(path='/$Extend/$UsnJrnl')
    stream = next(item.info for item in entry if item.info.name == b'$J')
    assert stream.size == logical_bytes
    if sparse_clusters:
        assert entry.read_random(0, SECTOR, stream.type, stream.id) == b'\0' * SECTOR
    for offset, content in payloads:
        assert entry.read_random(sparse_clusters * SECTOR + offset, len(content), stream.type, stream.id) == content


def main():
    if not __debug__:
        raise SystemExit('USN window verification requires Python assertions')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--candidate', action='store_true', help='also verify the isolated build receipt')
    args = parser.parse_args()
    baseline = ROOT / 'artifacts/csv-0.10.0-baseline-hashes.json'
    cli_sha = sha(CLI)
    assert any(Path(row['Path']) == CLI and row['Hash'].lower() == cli_sha
               for row in json.loads(baseline.read_text(encoding='utf-8-sig')))
    work = Path(tempfile.mkdtemp(prefix='lc-forensic-usn-window-', dir=ROOT / '.work'))
    subprocess.run([sys.executable, str(GENERATOR), str(work)], cwd=ROOT, check=True)
    helpers = runpy.run_path(str(GENERATOR))
    template = (work / 'source/no-j-stream.img').read_bytes()
    sparse = work / 'sparse-v3.img'
    sparse_clusters = 4096
    sparse_offset = sparse_clusters * SECTOR
    v3 = make_v3('非驻留.txt', sparse_offset, 1_700_000_010)
    make_nonresident_journal(sparse, template, sparse_clusters, 1, [(0, v3)], helpers)
    boundary = work / 'beyond-window.img'
    first = helpers['usn_v2']('first.txt', 0, 0x100, 1_700_000_020)
    beyond = helpers['usn_v2']('after-limit.txt', WINDOW, 0x2000, 1_700_000_021)
    make_nonresident_journal(boundary, template, 0, WINDOW // SECTOR + 1,
                             [(0, first), (WINDOW, beyond)], helpers)
    exact = work / 'exact-window.img'
    make_nonresident_journal(exact, template, 0, WINDOW // SECTOR, [(0, first)], helpers)
    resident = work / 'source/populated.img'
    files = [sparse, boundary, exact, resident]
    before = [(file.stat().st_mtime_ns, sha(file)) for file in files]
    requests = [
        dict(id='sparse-image', command='images open', args={'path': str(sparse)}),
        dict(id='sparse', command='files usn-journal records list', args={
            'imageId': {'$ref': 'sparse-image#/id'}, 'nodeId': 'part:0', 'pageSize': 1}),
        dict(id='large-image', command='images open', args={'path': str(boundary)}),
        dict(id='window', command='files usn-journal records list', args={
            'imageId': {'$ref': 'large-image#/id'}, 'nodeId': 'part:0', 'pageSize': 1}),
        dict(id='exact-image', command='images open', args={'path': str(exact)}),
        dict(id='exact', command='files usn-journal records list', args={
            'imageId': {'$ref': 'exact-image#/id'}, 'nodeId': 'part:0', 'pageSize': 1}),
        dict(id='resident-image', command='images open', args={'path': str(resident)}),
        dict(id='page1', command='files usn-journal records list', args={
            'imageId': {'$ref': 'resident-image#/id'}, 'nodeId': 'part:0', 'pageSize': 2}),
        dict(id='page2', command='files usn-journal records list', args={
            'imageId': {'$ref': 'resident-image#/id'}, 'nodeId': 'part:0', 'pageSize': 2,
            'cursor': {'$ref': 'page1#/nextCursor'}}),
    ]
    wire = ''.join(json.dumps(request) + '\n' for request in requests)
    env = {key: value for key, value in os.environ.items() if not key.upper().startswith('LOVELYCARVE_')}
    def run(executable):
        process = subprocess.run([str(executable), 'session', '--jobs', '1'], input=wire, encoding='utf-8',
                                 capture_output=True, env=env, cwd=work, timeout=90,
                                 creationflags=subprocess.CREATE_NO_WINDOW)
        replies = [json.loads(line) for line in process.stdout.splitlines() if line.strip()]
        assert [reply['id'] for reply in replies] == [request['id'] for request in requests]
        assert process.returncode == 0, [reply.get('error') for reply in replies if 'error' in reply]
        return {reply['id']: reply['result'] for reply in replies}

    by_id = run(CLI)
    expected_v3 = dict(usn=sparse_offset, fileRecord=65, parentRecord=5, fileAttributes=32,
                       name='非驻留.txt', timestamp='2023-11-14T22:13:30+00:00', reasons=['FILE_CREATE'])
    assert by_id['sparse'] == dict(items=[expected_v3], nextCursor=None, total=1, truncated=False)
    response = by_id['window']
    assert [item['name'] for item in response['items']] == ['first.txt']
    assert response['total'] == 1 and response['truncated'] is False and response['nextCursor'] is None
    assert by_id['exact'] == response
    assert len(by_id['page1']['items']) == 2 and len(by_id['page2']['items']) == 1
    assert by_id['page1']['total'] == by_id['page2']['total'] == 3
    assert [(file.stat().st_mtime_ns, sha(file)) for file in files] == before
    assert sha(CLI) == cli_sha
    source = helpers['NTFS']
    inputs = [CLI, baseline, GENERATOR, Path(__file__).resolve(), source]
    result = dict(format='scenario-receipt-v1', kind='lc-usn-sparse-and-window-audit', passed=True,
                  scenarios=[dict(id='P0-02-LC-USN-NONRESIDENT-V3', sampleSha256=before[0][1],
                                  environment=dict(platform=sys.platform, build=platform.version(), mode='owned-sparse-ntfs-v3'),
                                  target=dict(kind='baseline', id='lovelycarve-cli', sha256=cli_sha), passed=True)],
                  inputs=[dict(path=path.relative_to(ROOT).as_posix(), sha256=sha(path)) for path in inputs],
                  sparse=dict(independentTskRead=True, leadingSparseBytes=sparse_offset, records=1, fixtureSha256=before[0][1]),
                  window=dict(status='defect-reproduced', fixtureSha256=before[1][1], boundBytes=WINDOW,
                              oracleRecords=2, cliTotal=1, cliTruncated=False, cliNextCursor=None,
                              omittedRecordOffset=WINDOW), sourceUnchanged=True)
    if args.candidate:
        build_path = ROOT / 'artifacts/lc-usn-candidate-build.json'
        build = json.loads(build_path.read_text(encoding='utf-8-sig'))
        patch = ROOT / 'third-party/candidate-patches/lc-usn-window.patch'
        binary = (ROOT / build['binaryPath']).resolve(strict=True)
        assert binary.is_relative_to(ROOT / '.work/native-candidates')
        dll = binary.with_name('dokan2.dll')
        assert build['id'] == 'lc-usn-window' and build['candidateBuilt'] is True
        assert build['patchSha256'] == sha(patch)
        assert build['binarySha256'] == sha(binary) and build['dependencySha256'] == sha(dll)
        updated = run(binary)
        assert updated['window'] == dict(items=response['items'], nextCursor=None, truncated=True)
        assert all(updated[key] == by_id[key] for key in ('exact', 'sparse', 'page1', 'page2'))
        assert [(file.stat().st_mtime_ns, sha(file)) for file in files] == before
        target = dict(kind='candidate', id='lc-usn-window', sha256=build['binarySha256'])
        sample = hashlib.sha256(''.join(digest for _, digest in before).encode()).hexdigest()
        candidate = dict(format='scenario-receipt-v1', kind='lc-usn-window-candidate', passed=True,
                         inputs=[dict(path=path.relative_to(ROOT).as_posix(), sha256=sha(path))
                                 for path in [*inputs, build_path, patch, binary, dll]],
                         scenarios=[dict(id='P0-02-LC-USN-WINDOW-CANDIDATE', sampleSha256=sample,
                                         environment=dict(platform=sys.platform, build=platform.version(), mode='owned-usn-window-differential'),
                                         target=target, passed=True)],
                         exceedsLimit=dict(truncated=True, totalReported=False, recordsReturned=1),
                         exactLimitComplete=True, sparseV3Unchanged=True, residentPagingUnchanged=True,
                         sourceUnchanged=True)
        (ROOT / 'artifacts/lc-usn-candidate-verification.json').write_text(json.dumps(candidate, indent=2), encoding='utf-8')
    (ROOT / 'artifacts/p0-02-lc-usn-window.json').write_text(json.dumps(result, indent=2), encoding='utf-8')
    print(json.dumps(dict(sparseV3=True, largeWindowDefectReproduced=True, oracleRecords=2, returnedRecords=1,
                          candidateVerified=args.candidate)))


if __name__ == '__main__':
    main()
