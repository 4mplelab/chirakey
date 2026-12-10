#import <Foundation/Foundation.h>
#import <Carbon/Carbon.h>
#include <stdlib.h>
#include <string.h>

// HID usages -> macOS virtual key codes. The API approach is informed by
// Intersebbtor/ZMK-keymap-viewer (MIT); see NOTICE in this directory.
static const unsigned short keys[][2] = {
 {4,0x00},{5,0x0b},{6,0x08},{7,0x02},{8,0x0e},{9,0x03},{10,0x05},
 {11,0x04},{12,0x22},{13,0x26},{14,0x28},{15,0x25},{16,0x2e},{17,0x2d},
 {18,0x1f},{19,0x23},{20,0x0c},{21,0x0f},{22,0x01},{23,0x11},{24,0x20},
 {25,0x09},{26,0x0d},{27,0x07},{28,0x10},{29,0x06},
 {30,0x12},{31,0x13},{32,0x14},{33,0x15},{34,0x17},{35,0x16},{36,0x1a},{37,0x1c},{38,0x19},{39,0x1d},
 {45,0x1b},{46,0x18},{47,0x21},{48,0x1e},{49,0x2a},{50,0x2a},{51,0x29},{52,0x27},{53,0x32},{54,0x2b},{55,0x2f},{56,0x2c},
 {100,0x0a},{135,0x5e},{137,0x5d}
};
char *kv_layout_snapshot(void) {
 @autoreleasepool {
  if (![NSThread isMainThread]) return NULL;
  TISInputSourceRef source=TISCopyCurrentKeyboardLayoutInputSource();
  if (!source) return NULL;
  CFDataRef layoutData=TISGetInputSourceProperty(source,kTISPropertyUnicodeKeyLayoutData);
  NSString *name=(__bridge NSString *)TISGetInputSourceProperty(source,kTISPropertyLocalizedName);
  NSMutableDictionary *characters=[NSMutableDictionary dictionary];
  if (layoutData) {
   const UCKeyboardLayout *layout=(const UCKeyboardLayout *)CFDataGetBytePtr(layoutData);
   for (size_t i=0;i<sizeof(keys)/sizeof(keys[0]);i++) {
    for (unsigned int mods=0;mods<256;mods++) {
     if (mods&0x99) continue; // Control/GUI are shortcuts, not typed characters.
     UInt32 flags=0; if(mods&0x22)flags|=shiftKey>>8;if(mods&0x44)flags|=optionKey>>8;
     UInt32 dead=0;UniChar chars[8]={0};UniCharCount length=0;
     OSStatus status=UCKeyTranslate(layout,keys[i][1],kUCKeyActionDisplay,flags,LMGetKbdType(),kUCKeyTranslateNoDeadKeysMask,&dead,8,&length,chars);
     if(status!=noErr||length==0)continue;
     NSString *text=[NSString stringWithCharacters:chars length:length];
     if([text rangeOfCharacterFromSet:[NSCharacterSet controlCharacterSet]].location!=NSNotFound || [text rangeOfCharacterFromSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]].location!=NSNotFound)continue;
     if([text rangeOfComposedCharacterSequenceAtIndex:0].length!=text.length)continue;
     if(mods==0){NSString *upper=text.uppercaseString;if([upper rangeOfComposedCharacterSequenceAtIndex:0].length==upper.length)text=upper;}
     uint32_t code=((uint32_t)mods<<24)|(7<<16)|keys[i][0];
     characters[[NSString stringWithFormat:@"zmk:kp:%u:0",code]]=text;
    }
   }
  }
  NSData *json=[NSJSONSerialization dataWithJSONObject:@{@"supported":(layoutData?@YES:@NO),@"name":name?:@"",@"characters":characters} options:0 error:NULL];
  char *result=json?strndup(json.bytes,json.length):NULL;CFRelease(source);return result;
 }
}
static void (*changed)(void *)=NULL;
static void changed_callback(CFNotificationCenterRef center,void *observer,CFStringRef name,const void *object,CFDictionaryRef info){(void)center;(void)name;(void)object;(void)info;if(changed)changed(observer);}
void kv_layout_watch(void (*callback)(void *),void *context) {
 changed=callback;
 CFNotificationCenterAddObserver(CFNotificationCenterGetDistributedCenter(),context,changed_callback,kTISNotifySelectedKeyboardInputSourceChanged,NULL,CFNotificationSuspensionBehaviorDeliverImmediately);
}
void kv_layout_free(char *data){free(data);}
