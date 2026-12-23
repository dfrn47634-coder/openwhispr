#define WIN32_LEAN_AND_MEAN
#include <stdio.h>
#include <stdlib.h>
#include <wchar.h>
#include <windows.h>
static void pump(int ms) {
  ULONGLONG end = GetTickCount64() + ms;
  MSG m;
  do {
    while (PeekMessageW(&m, 0, 0, 0, PM_REMOVE)) {
      TranslateMessage(&m);
      DispatchMessageW(&m);
    }
    Sleep(5);
  } while (GetTickCount64() < end);
}
static BOOL setText(HWND owner, const wchar_t *text) {
  if (!OpenClipboard(owner))
    return FALSE;
  BOOL ok = FALSE;
  size_t n = (wcslen(text) + 1) * sizeof(wchar_t);
  HGLOBAL mem = GlobalAlloc(GMEM_MOVEABLE, n);
  if (mem) {
    void *p = GlobalLock(mem);
    if (p) {
      memcpy(p, text, n);
      GlobalUnlock(mem);
      EmptyClipboard();
      ok = SetClipboardData(CF_UNICODETEXT, mem) != NULL;
    }
  }
  if (!ok && mem)
    GlobalFree(mem);
  CloseClipboard();
  return ok;
}
static BOOL run(char *cmd) {
  STARTUPINFOA si = {0};
  si.cb = sizeof(si);
  PROCESS_INFORMATION pi = {0};
  if (!CreateProcessA(NULL, cmd, NULL, NULL, FALSE, CREATE_NO_WINDOW, NULL,
                      NULL, &si, &pi))
    return FALSE;
  ULONGLONG until = GetTickCount64() + 20000;
  while (WaitForSingleObject(pi.hProcess, 0) == WAIT_TIMEOUT &&
         GetTickCount64() < until)
    pump(25);
  DWORD code = 1;
  GetExitCodeProcess(pi.hProcess, &code);
  CloseHandle(pi.hProcess);
  CloseHandle(pi.hThread);
  pump(700);
  return code == 0;
}
int main(int argc, char **argv) {
  const char *runner = getenv("QA_ENVIRONMENT");
  if (argc != 2 || !runner || strcmp(runner, "github-hosted"))
    return 2;
  HWND w = CreateWindowExW(0, L"STATIC", L"QA text target",
                           WS_VISIBLE | WS_OVERLAPPEDWINDOW, 120, 110, 540, 190,
                           NULL, NULL, NULL, NULL);
  HWND field = CreateWindowExW(
      0, L"EDIT", L"", WS_CHILD | WS_VISIBLE | WS_BORDER | ES_AUTOHSCROLL, 10,
      20, 470, 36, w, NULL, NULL, NULL);
  if (!field || !w)
    return 3;
  SetForegroundWindow(w);
  SetActiveWindow(w);
  SetFocus(field);
  pump(800);
  if (GetForegroundWindow() != w || GetFocus() != field)
    return 4;
  const wchar_t *sample = L"Voice sample: caf\u00e9 / 56 / \u4f60\u597d";
  if (!setText(w, sample))
    return 5;
  char cmd[2048];
  snprintf(cmd, sizeof(cmd), "\"%s\" --restore-window %p", argv[1], (void *)w);
  if (!run(cmd))
    return 6;
  wchar_t actual[256];
  GetWindowTextW(field, actual, 256);
  if (wcscmp(actual, sample))
    return 7;
  printf("PASS paste and target\n");
  if (GetForegroundWindow() != w || GetFocus() != field)
    return 8;
  INPUT chord[6] = {0};
  WORD keys[6] = {VK_LCONTROL, VK_F11, VK_F11, VK_LCONTROL, VK_F11, VK_F11};
  for (int i = 0; i < 6; i++) {
    chord[i].type = INPUT_KEYBOARD;
    chord[i].ki.wVk = keys[i];
    chord[i].ki.dwFlags = (i == 3 || i == 5) ? KEYEVENTF_KEYUP : 0;
  }
  for (int k = 0; k < 2; k++) {
    if (GetForegroundWindow() != w)
      return 9;
    if (SendInput(6, chord, sizeof(INPUT)) != 6)
      return 10;
    pump(650);
  }
  DestroyWindow(w);
  puts("PASS fixture sent two repeated modifier-first-release chords");
  return 0;
}
