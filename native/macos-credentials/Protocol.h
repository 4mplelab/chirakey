#import <Foundation/Foundation.h>

#define KV_SERVICE_ID @"works.simplelab.keymap-viewer.credentials.v1"
#define KV_CLIENT_ID @"works.simplelab.keyboard-viewer"
#define KV_CERT_SHA1 @"1527f0cee6555a9cabb3f23e986cbbd8a5d934a5"
#define KV_KEYCHAIN_SERVICE @"works.simplelab.keymap-viewer.input-stream.v2"

static inline NSString *KVRequirement(NSString *identifier) {
    return [NSString stringWithFormat:@"identifier \"%@\" and certificate leaf = H\"%@\"", identifier, KV_CERT_SHA1];
}

@protocol KVCredentials
- (void)request:(NSString *)operation account:(NSString *)account data:(NSData *)data
         reply:(void (^)(int32_t status, NSData *value))reply;
@end
