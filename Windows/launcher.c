/* x64 Win32 bootstrap. No CRT, shell commands or downloaded code at runtime. */
typedef unsigned int DWORD;
typedef unsigned short WCHAR;
typedef const WCHAR *Text;
typedef void *Handle;
typedef int BOOL;
#define API __declspec(dllimport)
#define COUNT(a) (sizeof(a) / sizeof((a)[0]))
#define CAPACITY 32768

typedef struct {
    DWORD cb;
    WCHAR *reserved, *desktop, *title;
    DWORD x, y, cx, cy, xChars, yChars, attr, flags;
    unsigned short show, spare;
    unsigned char *padding;
    Handle in, out, err;
} Startup;
typedef struct { Handle process, thread; DWORD pid, tid; } Process;
typedef struct { Text name; DWORD offset, size; } Entry;
_Static_assert(sizeof(Startup)==104 && sizeof(Process)==24, "Requires x64 ABI");

API DWORD GetTempPathW(DWORD, WCHAR *);
API BOOL CreateDirectoryW(Text, void *);
API BOOL RemoveDirectoryW(Text);
API Handle CreateFileW(Text, DWORD, DWORD, void *, DWORD, DWORD, Handle);
API BOOL WriteFile(Handle, const void *, DWORD, DWORD *, void *);
API BOOL DeleteFileW(Text);
API BOOL CloseHandle(Handle);
API WCHAR *GetCommandLineW(void);
API BOOL CreateProcessW(Text, WCHAR *, void *, void *, BOOL, DWORD, void *, Text, Startup *, Process *);
API DWORD WaitForSingleObject(Handle, DWORD);
API BOOL GetExitCodeProcess(Handle, DWORD *);
API __declspec(noreturn) void ExitProcess(DWORD);
API int MessageBoxW(Handle, Text, Text, DWORD);
API WCHAR **CommandLineToArgvW(Text, int *);
API int CoCreateGuid(void *);
API int StringFromGUID2(const void *, WCHAR *, int);

#include "entries.h"

extern const unsigned char payload[], payloadEnd[];
static WCHAR root[CAPACITY], path[CAPACITY], command[CAPACITY];
static Startup startup;
static Process process;
static DWORD prefix;

static BOOL same(Text a, Text b) {
    while (*a && *a == *b) { ++a; ++b; }
    return *a == *b;
}

static void setPath(Text name) {
    DWORD i = prefix;
    path[i++] = L'\\';
    while (*name) path[i++] = *name++;
    path[i] = 0;
}

static DWORD launch(BOOL selftest) {
    if ((unsigned long long)payloadEnd - (unsigned long long)payload != payloadBytes) return 11;

    DWORD guid[4];
    prefix = GetTempPathW(CAPACITY, root);
    if (!prefix || prefix > CAPACITY - 256 || CoCreateGuid(guid) != 0) return 12;
    root[prefix++] = L'S';
    root[prefix++] = L'G';
    root[prefix++] = L'S';
    if (StringFromGUID2(guid, root + prefix, 39) != 39) return 12;
    prefix += 38;
    if (!CreateDirectoryW(root, 0)) return 12;
    for (DWORD i=0; i<prefix; ++i) path[i]=root[i];

    setPath(L"static");
    if (!CreateDirectoryW(path, 0)) { RemoveDirectoryW(root); return 12; }
    DWORD created = 0, result = 13;
    while (created < COUNT(entries)) {
        const Entry *file = &entries[created];
        setPath(file->name);
        Handle h = CreateFileW(path, 0x40000000, 0, 0, 1, 0x80, 0); /* CREATE_NEW */
        if (h == (Handle)-1) goto cleanup;
        ++created;
        DWORD n = 0;
        BOOL ok = WriteFile(h, payload + file->offset, file->size, &n, 0);
        CloseHandle(h);
        if (!ok || n != file->size) goto cleanup;
    }
    setPath(L"python.exe");
    Text flags = selftest ? L"\" -I -B dashboard.py --self-test" : L"\" -I -B dashboard.py";
    DWORD pos=0;
    command[pos++]=L'"';
    for (DWORD i=0; path[i]; ++i) command[pos++]=path[i];
    while (*flags) command[pos++]=*flags++;
    command[pos]=0;
    startup.cb = sizeof(startup);
    result = 14;
    /* Invoke the identical interpreter for both modes, with no console window. */
    if (CreateProcessW(path, command, 0, 0, 0, 0x08000000, 0, root, &startup, &process)) {
        CloseHandle(process.thread);
        if (WaitForSingleObject(process.process, 0xffffffff) == 0)
            GetExitCodeProcess(process.process, &result);
        CloseHandle(process.process);
        if (result == 0xc000007b) result = 15; /* child loader, not the outer EXE */
    }
cleanup:
    while (created) {
        setPath(entries[--created].name);
        DeleteFileW(path);
    }
    setPath(L"static");
    RemoveDirectoryW(path);
    RemoveDirectoryW(root);
    return result;
}

void entry(void) {
    int argc = 0;
    WCHAR **argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    if (!argv || argc < 1 || argc > 2 || (argc==2 && !same(argv[1], L"--self-test"))) ExitProcess(10);
    DWORD code = launch(argc == 2);
    if (argc == 1 && code && code != 20) {
        MessageBoxW(0, code == 12 || code == 13
            ? L"无法在当前用户的临时文件夹中准备运行文件。请检查文件夹权限和可用空间。"
            : L"积分板未能正常运行。请重新打开，若仍失败，请重新下载完整的 Windows x64 版。",
            L"SGS 掼蛋积分板", 0x10);
    }
    ExitProcess(code);
}
