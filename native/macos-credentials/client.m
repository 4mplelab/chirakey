#import "Protocol.h"
#include <string.h>

// Only the native host calls this bridge. Credential bytes never enter JS.
int32_t kv_credentials_request(const char *operation, const char *account,
    const uint8_t *input, size_t inputLength, uint8_t *output, size_t capacity,
    size_t *outputLength, char *error, size_t errorCapacity) {
    @autoreleasepool {
        if (!operation || !account || inputLength > 64 || !outputLength) return -50;
        *outputLength = 0;
        if (@available(macOS 13.0, *)) {
            NSXPCConnection *connection = [[NSXPCConnection alloc] initWithServiceName:KV_SERVICE_ID];
            [connection setCodeSigningRequirement:KVRequirement(KV_SERVICE_ID)];
            connection.remoteObjectInterface = [NSXPCInterface interfaceWithProtocol:@protocol(KVCredentials)];
            dispatch_semaphore_t completed = dispatch_semaphore_create(0);
            NSObject *lock = [NSObject new];
            __block int32_t result = -1;
            __block NSData *response = nil;
            __block NSString *failure = nil;
            __block BOOL finished = NO;
            void (^complete)(int32_t, NSData *, NSString *) = ^(int32_t status, NSData *value, NSString *message) {
                @synchronized(lock) {
                    if (finished) return;
                    finished = YES; result = status; response = value; failure = message;
                    dispatch_semaphore_signal(completed);
                }
            };
            connection.interruptionHandler = ^{ complete(-1, nil, @"認証部品との接続が中断されました"); };
            [connection resume];
            id<KVCredentials> remote = [connection remoteObjectProxyWithErrorHandler:^(NSError *e) {
                complete(-1, nil, [NSString stringWithFormat:@"認証部品を利用できません (%ld): %@", (long)e.code, e.localizedDescription]);
            }];
            [remote request:[NSString stringWithUTF8String:operation]
                    account:[NSString stringWithUTF8String:account]
                       data:[NSData dataWithBytes:input length:inputLength]
                      reply:^(int32_t status, NSData *value) { complete(status, value, nil); }];
            if (dispatch_semaphore_wait(completed, dispatch_time(DISPATCH_TIME_NOW, 18 * NSEC_PER_SEC)) != 0) {
                complete(-1, nil, @"キーチェーンの確認待ちです。Macの画面で許可後、再読み込みしてください。");
            }
            [connection invalidate];
            @synchronized(lock) {
                if (result == 0 && response.length <= capacity) {
                    if (response.length) memcpy(output, response.bytes, response.length);
                    *outputLength = response.length;
                } else if (result == 0) { result = -50; }
                if (failure && error && errorCapacity) {
                    snprintf(error, errorCapacity, "%s", failure.UTF8String);
                }
                return result;
            }
        }
        if (error && errorCapacity) snprintf(error, errorCapacity, "%s", "固定認証部品にはmacOS 13以降が必要です");
        return -1;
    }
}
