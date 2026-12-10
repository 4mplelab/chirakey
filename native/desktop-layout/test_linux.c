// Run in an isolated Xvfb display; never changes the user's desktop layout.
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <gdk/gdk.h>
#include <gdk/gdkx.h>
#include <X11/XKBlib.h>
#include "keys.h"
extern char *kv_desktop_layout_read(void *, kv_layout_entry);
extern void kv_desktop_layout_free(char *);
extern void kv_desktop_layout_watch(void (*)(void *), void *);
static char entries[256][256][32];
static unsigned changes;
static void entry(void *ctx, unsigned usage, unsigned mods, const char *text) {
 (void)ctx; assert(usage < 256 && mods < 256);
 snprintf(entries[usage][mods], sizeof(entries[usage][mods]), "%s", text);
}
static char *read_map(void) { memset(entries, 0, sizeof(entries)); return kv_desktop_layout_read(NULL, entry); }
static void changed(void *ctx) { (void)ctx; ++changes; }
static void pump(void) {
 for (unsigned i = 0; i < 100; ++i) { while (g_main_context_iteration(NULL, FALSE)) {} g_usleep(5000); }
}
int main(int argc, char **argv) {
 gdk_init(&argc, &argv);
 assert(system("setxkbmap -layout us,de") == 0); pump();
 char *name = read_map(); assert(name && strstr(name, "English")); kv_desktop_layout_free(name);
 assert(!strcmp(entries[4][0], "A"));
 assert(!strcmp(entries[31][2], "@"));
 assert(!strcmp(entries[52][2], "\""));
 assert(!entries[4][1][0] && !entries[4][8][0] && !entries[4][4][0]);
 kv_desktop_layout_watch(changed, NULL);
 Display *d = gdk_x11_display_get_xdisplay(gdk_display_get_default());
 assert(XkbLockGroup(d, XkbUseCoreKbd, 1)); XSync(d, False); pump();
 assert(changes > 0);
 name = read_map(); assert(name && strstr(name, "German")); kv_desktop_layout_free(name);
 assert(!strcmp(entries[31][2], "\""));
 assert(!strcmp(entries[28][0], "Z"));
 assert(!strcmp(entries[8][0x40], "€"));
 assert(!strcmp(entries[31][0x20], "\""));
 assert(!entries[53][0][0]); // German dead circumflex: original label retained.
 unsigned before = changes;
 assert(system("setxkbmap -layout us") == 0); pump(); assert(changes > before);
 name = read_map(); assert(name); kv_desktop_layout_free(name); assert(!strcmp(entries[31][2], "@"));
 assert(system("setxkbmap -layout jp") == 0); pump();
 name = read_map(); assert(name); kv_desktop_layout_free(name);
 assert(!strcmp(entries[31][2], "\""));
 assert(!strcmp(entries[47][0], "@"));
 g_setenv("XDG_SESSION_TYPE", "wayland", TRUE);
 name = read_map(); assert(!name && !entries[4][0][0]);
 puts("PASS: US/German/Japanese, Shift/AltGr, shortcuts, dead keys, group/map events, Wayland fallback");
 return 0;
}
