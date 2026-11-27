/* Read-only protocol: stdin is [root length in UTF-16 units, path, NUL], all LE.
 * The caller passes a normalized extended-length path with no empty components.
 * Status: 0 safe, 10 reparse point, 11 attributes unavailable, 12 invalid request.
 */
#define WIN32_LEAN_AND_MEAN
#include <windows.h>

static WCHAR packet[32768];

static UINT check(WCHAR *end, const WCHAR *path) {
    WCHAR saved = *end;
    *end = L'\0';
    DWORD attrs = GetFileAttributesW(path);
    *end = saved;
    if (attrs == INVALID_FILE_ATTRIBUTES) return 11;
    return (attrs & FILE_ATTRIBUTE_REPARSE_POINT) ? 10 : 0;
}

static UINT run(void) {
    HANDLE input = GetStdHandle(STD_INPUT_HANDLE);
    DWORD size = 0;
    for (;;) {
        DWORD count = 0;
        BYTE extra;
        DWORD room = (DWORD)sizeof(packet) - size;
        if (!ReadFile(input, room ? (BYTE *)packet + size : &extra, room ? room : 1,
                      &count, NULL)) {
            if (GetLastError() != ERROR_BROKEN_PIPE) return 12;
            break;
        }
        if (!count) break;
        if (!room) return 12;
        size += count;
    }
    if (size < 6 || size % sizeof(WCHAR)) return 12;
    WCHAR *path = packet + 1;
    WCHAR *last = packet + size / sizeof(WCHAR) - 1;
    if (*last || !packet[0] || packet[0] > last - path) return 12;
    for (WCHAR *p = path; p < last; ++p) if (!*p) return 12;

    WCHAR *end = path + packet[0];
    UINT status = check(end, path);
    if (status || end == last) return status;
    if (end[-1] != L'\\') {
        if (*end != L'\\') return 12;
        ++end;
    }
    // Do not query a descendant until its parent has passed.
    while (++end <= last) {
        if (end == last || *end == L'\\') {
            status = check(end, path);
            if (status || end == last) return status;
        }
    }
    return 12;
}

void WINAPI attributes_entry(void) {
    ExitProcess(run());
}
