#import <Foundation/Foundation.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
extern int32_t kv_credentials_request(const char *, const char *, const uint8_t *, size_t,
    uint8_t *, size_t, size_t *, char *, size_t);
int main(int argc, const char **argv) {
    if (argc == 1) {
        NSString *bundle = [NSBundle mainBundle].bundlePath;
        NSString *path = [[bundle stringByDeletingLastPathComponent] stringByAppendingPathComponent:
            [[[bundle lastPathComponent] stringByDeletingPathExtension] stringByAppendingString:@".result.txt"]];
        freopen(path.fileSystemRepresentation, "w", stdout);
    }
    uint8_t output[64] = {0}; size_t length = 0; char error[1024] = {0};
    int32_t status = kv_credentials_request("ping", "", NULL, 0, output, 64, &length, error, sizeof(error));
    BOOL deny = (argc > 1 && strcmp(argv[1], "deny") == 0) ||
        (argc == 1 && ![[[NSBundle mainBundle] objectForInfoDictionaryKey:@"CFBundleName"] isEqualToString:@"trusted"]);
    if (deny) {
        printf("untrusted peer rejected: %s (status %d)\n", status != 0 ? "yes" : "NO", status);
        return status != 0 ? 0 : 1;
    }
    if (status != 0 || length != 14 || memcmp(output, "credentials-v1", 14) != 0) {
        printf("ping failed: %d %s\n", status, error); return 1;
    }
    const char *account = "9fa62decc080e8ba51dc657f1fd5bc1d5acdfaaefc3c5f6a728b4e42459c830f";
    uint8_t fixture[64]; memset(fixture, 0x42, 64);
    status = kv_credentials_request("write", account, fixture, 64, output, 64, &length, error, sizeof(error));
    if (status != 0) { printf("fixture write failed: %d %s\n", status, error); return 1; }
    status = kv_credentials_request("read", account, NULL, 0, output, 64, &length, error, sizeof(error));
    BOOL readOK = status == 0 && length == 64 && memcmp(output, fixture, 64) == 0;
    int32_t deleted = kv_credentials_request("delete", account, NULL, 0, output, 64, &length, error, sizeof(error));
    if (!readOK || deleted != 0) { printf("fixture roundtrip failed: %d / %d\n", status, deleted); return 1; }
    status = kv_credentials_request("read", "bad-account", NULL, 0, output, 64, &length, error, sizeof(error));
    if (status != -50) { printf("invalid account accepted\n"); return 1; }
    printf("trusted peer: ping and dummy credential write/read/delete passed; invalid account rejected\n");
    return 0;
}
