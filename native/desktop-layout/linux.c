#include <gdk/gdk.h>
#include <gdk/gdkx.h>
#include <X11/XKBlib.h>
#include <stdlib.h>
#include <string.h>
#include "keys.h"

static Display *display(void) {
 GdkDisplay *gdk = gdk_display_get_default();
 const char *session = g_getenv("XDG_SESSION_TYPE");
 const char *wayland = g_getenv("WAYLAND_DISPLAY");
 // XWayland's keymap does not describe other, native Wayland applications.
 if ((session && !strcmp(session, "wayland")) || (wayland && *wayland)) return NULL;
 return gdk && GDK_IS_X11_DISPLAY(gdk) ? gdk_x11_display_get_xdisplay(gdk) : NULL;
}
static unsigned keycode(XkbDescPtr map, const char *name) {
 for (unsigned k = map->min_key_code; k <= map->max_key_code; ++k)
  if (!strncmp(map->names->keys[k].name, name, XkbKeyNameLength)) return k;
 return 0;
}
char *kv_desktop_layout_read(void *context, kv_layout_entry entry) {
 Display *d = display();
 if (!d) return NULL;
 XkbStateRec state;
 if (XkbGetState(d, XkbUseCoreKbd, &state) != Success) return NULL;
 XkbDescPtr map = XkbGetKeyboard(d, XkbAllComponentsMask, XkbUseCoreKbd);
 if (!map) return NULL;
 if (XkbGetNames(d, XkbKeyNamesMask | XkbGroupNamesMask, map) != Success || !map->names || !map->names->keys) {
  XkbFreeKeyboard(map, XkbAllComponentsMask, True); return NULL;
 }
 unsigned group = state.group;
 char *atom = group < XkbNumKbdGroups && map->names->groups[group] != None ? XGetAtomName(d, map->names->groups[group]) : NULL;
 char *name = g_strdup_printf("%s (X11)", atom ? atom : "XKB");
 if (atom) XFree(atom);
 unsigned altgr_code = keycode(map, "RALT");
 unsigned altgr = 0;
 // An RAlt key may be plain Alt in one group and LevelThree in another.
 // Its per-group server action, rather than the shared modifier map, decides.
 if (altgr_code && XkbKeyHasActions(map, altgr_code)) {
  unsigned key_group = group < XkbKeyNumGroups(map, altgr_code) ? group : 0;
  XkbAction *action = XkbKeyActionEntry(map, altgr_code, 0, key_group);
  if (action && action->type == XkbSA_SetMods) altgr = action->mods.mask;
 }
 for (size_t i = 0; i < sizeof(kv_keys) / sizeof(kv_keys[0]); ++i) {
  unsigned key = keycode(map, kv_keys[i].name);
  if (!key) continue;
  for (unsigned mods = 0; mods < 256; ++mods) {
   if (mods & 0x9d) continue; // Keep Ctrl/GUI/left Alt shortcut labels.
   if ((mods & 0x40) && (!altgr || (altgr & Mod1Mask))) continue;
   unsigned flags = (mods & 0x22 ? ShiftMask : 0) | (mods & 0x40 ? altgr : 0);
   unsigned consumed = 0; KeySym sym = NoSymbol;
   if (!XkbTranslateKeyCode(map, (KeyCode)key, XkbBuildCoreState(flags, group), &consumed, &sym)) continue;
   if ((mods & 0x40) && !(consumed & altgr)) continue;
   gunichar c = gdk_keyval_to_unicode((guint)sym);
   if (!c || !g_unichar_isgraph(c)) continue; // Dead/composition keys retain original labels.
   if (mods == 0) c = g_unichar_toupper(c);
   char text[8] = {0}; g_unichar_to_utf8(c, text);
   entry(context, kv_keys[i].usage, mods, text);
  }
 }
 XkbFreeKeyboard(map, XkbAllComponentsMask, True);
 return name;
}
void kv_desktop_layout_free(char *data) { g_free(data); }
static void (*changed)(void *);
static void *changed_context;
static int event_base;
static guint pending;
static gboolean notify(gpointer unused) {
 (void)unused; pending = 0; changed(changed_context); return G_SOURCE_REMOVE;
}
static GdkFilterReturn filter(GdkXEvent *event, GdkEvent *gdk_event, gpointer unused) {
 (void)gdk_event; (void)unused;
 XEvent *x = event;
 if (x->type == event_base) {
  XkbEvent *kb = (XkbEvent *)x;
  int refresh = kb->any.xkb_type == XkbMapNotify || kb->any.xkb_type == XkbNewKeyboardNotify || kb->any.xkb_type == XkbNamesNotify;
  if (kb->any.xkb_type == XkbStateNotify)
   refresh = (kb->state.changed & (XkbGroupStateMask | XkbGroupBaseMask | XkbGroupLatchMask | XkbGroupLockMask)) != 0;
  if (refresh && !pending) pending = g_idle_add(notify, NULL);
 }
 return GDK_FILTER_CONTINUE;
}
void kv_desktop_layout_watch(void (*callback)(void *), void *context) {
 Display *d = display(); int opcode, error, major = XkbMajorVersion, minor = XkbMinorVersion;
 if (!d || !XkbQueryExtension(d, &opcode, &event_base, &error, &major, &minor)) return;
 changed = callback; changed_context = context;
 unsigned masks = XkbNewKeyboardNotifyMask | XkbMapNotifyMask | XkbNamesNotifyMask;
 XkbSelectEvents(d, XkbUseCoreKbd, masks, masks);
 unsigned details = XkbGroupStateMask | XkbGroupBaseMask | XkbGroupLatchMask | XkbGroupLockMask;
 // Change only these detail bits, preserving GDK's existing subscriptions.
 XkbSelectEventDetails(d, XkbUseCoreKbd, XkbStateNotify, details, details);
 gdk_window_add_filter(NULL, filter, NULL);
}
