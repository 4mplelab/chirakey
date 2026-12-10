#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <stdlib.h>
#include <stdio.h>
#include <string.h>
#include "keys.h"

static HKL current_layout(void) {
 HWND window = GetForegroundWindow();
 DWORD thread = window ? GetWindowThreadProcessId(window, NULL) : 0;
 // A missing foreground window (e.g. locked desktop) is not our own layout.
 return thread ? GetKeyboardLayout(thread) : NULL;
}
static int single_printable(const WCHAR *text, int length) {
 if (length != 1 && !(length == 2 && text[0] >= 0xd800 && text[0] <= 0xdbff && text[1] >= 0xdc00 && text[1] <= 0xdfff)) return 0;
 WORD type[8] = {0};
 if (!GetStringTypeW(CT_CTYPE1, text, length, type)) return 0;
 return !(type[0] & (C1_CNTRL | C1_SPACE));
}
// Exported separately so the platform test can exercise explicit layouts.
char *kv_windows_layout_read(HKL layout, void *context, kv_layout_entry entry) {
 if (!layout) return NULL;
 WCHAR language[128] = {0};
 if (!GetLocaleInfoW((LCID)((ULONG_PTR)layout & 0xffff), LOCALE_SLANGUAGE, language, 128))
  lstrcpyW(language, L"Windows");
 char label[520] = {0};
 WideCharToMultiByte(CP_UTF8, 0, language, -1, label, sizeof(label) - 16, NULL, NULL);
 size_t used = strlen(label);
 // Include the physical layout identity, not just its language.
 snprintf(label + used, sizeof(label) - used, " (%08lX)", (unsigned long)(ULONG_PTR)layout);
 for (size_t i = 0; i < sizeof(kv_keys) / sizeof(kv_keys[0]); ++i) {
  UINT vk = MapVirtualKeyExW(kv_keys[i].scan, MAPVK_VSC_TO_VK_EX, layout);
  if (!vk || vk >= 256) continue;
  for (unsigned mods = 0; mods < 256; ++mods) {
   // Ctrl/GUI and plain left Alt are shortcuts. Right Alt can produce AltGr.
   if (mods & 0x9d) continue;
   BYTE state[256] = {0};
   if (mods & 0x22) state[VK_SHIFT] = 0x80;
   if (mods & 0x02) state[VK_LSHIFT] = 0x80;
   if (mods & 0x20) state[VK_RSHIFT] = 0x80;
   if (mods & 0x40) {
    state[VK_CONTROL] = state[VK_LCONTROL] = state[VK_MENU] = state[VK_RMENU] = 0x80;
   }
   WCHAR text[8] = {0};
   // Flag 4 leaves Windows' dead-key buffer unchanged (Windows 10 1607+).
   // This uses synthetic modifier state; it never reads actual keystrokes.
   int length = ToUnicodeEx(vk, kv_keys[i].scan, state, text, 8, 4, layout);
   if (!single_printable(text, length)) continue;
   if (mods == 0) {
    WCHAR upper[8] = {0};
    int n = LCMapStringW(LOCALE_INVARIANT, LCMAP_UPPERCASE, text, length, upper, 8);
    if (single_printable(upper, n)) { memcpy(text, upper, n * sizeof(WCHAR)); length = n; }
   }
   char utf8[32] = {0};
   int n = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, text, length, utf8, sizeof(utf8) - 1, NULL, NULL);
   if (n > 0) entry(context, kv_keys[i].usage, mods, utf8);
  }
 }
 return _strdup(label);
}
char *kv_desktop_layout_read(void *context, kv_layout_entry entry) {
 return kv_windows_layout_read(current_layout(), context, entry);
}
void kv_desktop_layout_free(char *data) { free(data); }
static void (*changed)(void *);
static void *changed_context;
static HKL previous;
static UINT_PTR timer;
static int polling_enabled;
static VOID CALLBACK tick(HWND window, UINT message, UINT_PTR id, DWORD time) {
 (void)window; (void)message; (void)time;
 // KillTimer does not remove messages already queued for the old timer.
 if (!polling_enabled || !timer || id != timer) return;
 HKL layout = current_layout();
 if (layout != previous) { previous = layout; changed(changed_context); }
}
void kv_desktop_layout_watch(void (*callback)(void *), void *context) {
 changed = callback; changed_context = context;
 // Register callbacks only. OFF at startup performs no OS lookup or polling.
}
int kv_desktop_layout_is_enabled(void) { return polling_enabled; }
int kv_desktop_layout_set_enabled(int enabled) {
 enabled = !!enabled;
 if (enabled == polling_enabled) return 1;
 if (!enabled) {
  polling_enabled = 0;
  if (timer) { KillTimer(NULL, timer); timer = 0; }
  return 1;
 }
 // A language can change in another app without a message to this window.
 // Check only its HKL every five seconds; build/emit a table only when changed.
 timer = SetTimer(NULL, 0, 5000, tick);
 if (!timer) return 0;
 polling_enabled = 1;
 previous = current_layout();
 changed(changed_context); // Refresh immediately, including after OFF -> ON.
 return 1;
}
