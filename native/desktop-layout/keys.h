#ifndef KV_LAYOUT_KEYS_H
#define KV_LAYOUT_KEYS_H
#include <stdint.h>
#include <stddef.h>
// USB keyboard usages -> physical PC scan codes / XKB physical key names.
// Neither the US printed legend nor the configured OS language is assumed.
static const struct { unsigned usage, scan; const char *name; } kv_keys[] = {
 {4,0x1e,"AC01"},{5,0x30,"AB05"},{6,0x2e,"AB03"},{7,0x20,"AC03"},
 {8,0x12,"AD03"},{9,0x21,"AC04"},{10,0x22,"AC05"},{11,0x23,"AC06"},
 {12,0x17,"AD08"},{13,0x24,"AC07"},{14,0x25,"AC08"},{15,0x26,"AC09"},
 {16,0x32,"AB07"},{17,0x31,"AB06"},{18,0x18,"AD09"},{19,0x19,"AD10"},
 {20,0x10,"AD01"},{21,0x13,"AD04"},{22,0x1f,"AC02"},{23,0x14,"AD05"},
 {24,0x16,"AD07"},{25,0x2f,"AB04"},{26,0x11,"AD02"},{27,0x2d,"AB02"},
 {28,0x15,"AD06"},{29,0x2c,"AB01"},
 {30,0x02,"AE01"},{31,0x03,"AE02"},{32,0x04,"AE03"},{33,0x05,"AE04"},
 {34,0x06,"AE05"},{35,0x07,"AE06"},{36,0x08,"AE07"},{37,0x09,"AE08"},
 {38,0x0a,"AE09"},{39,0x0b,"AE10"},
 {45,0x0c,"AE11"},{46,0x0d,"AE12"},{47,0x1a,"AD11"},{48,0x1b,"AD12"},
 {49,0x2b,"BKSL"},{50,0x2b,"BKSL"},{51,0x27,"AC10"},{52,0x28,"AC11"},
 {53,0x29,"TLDE"},{54,0x33,"AB08"},{55,0x34,"AB09"},{56,0x35,"AB10"},
 {100,0x56,"LSGT"},{135,0x73,"AB11"},{137,0x7d,"AE13"}
};
typedef void (*kv_layout_entry)(void *, unsigned, unsigned, const char *);
#endif
