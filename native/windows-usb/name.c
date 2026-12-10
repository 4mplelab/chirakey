// Windows names USB CDC ports with the driver's text ("USB シリアル デバイス (COM4)").
// The device's own USB product string (iProduct, e.g. "LisM") is the
// BusReportedDeviceDesc of the composite parent, or of the port itself when the
// device is not composite.
#include <windows.h>
#include <initguid.h>
#include <devpkey.h>
#include <devguid.h>
#include <setupapi.h>
#include <cfgmgr32.h>
#include <wchar.h>

static int read_string(DEVINST node, const DEVPROPKEY *key, wchar_t *out, ULONG bytes) {
    DEVPROPTYPE type = 0;
    ULONG size = bytes;
    if (CM_Get_DevNode_PropertyW(node, key, &type, (PBYTE)out, &size, 0) != CR_SUCCESS)
        return 0;
    return type == DEVPROP_TYPE_STRING && size > sizeof(wchar_t) && out[0] != 0;
}

static int bus_name(DEVINST port, wchar_t *out, unsigned len) {
    ULONG bytes = len * sizeof(wchar_t);
    DEVINST parent = 0;
    wchar_t service[64];
    if (CM_Get_Parent(&parent, port, 0) == CR_SUCCESS &&
        read_string(parent, &DEVPKEY_Device_Service, service, sizeof(service)) &&
        _wcsicmp(service, L"usbccgp") == 0 &&
        read_string(parent, &DEVPKEY_Device_BusReportedDeviceDesc, out, bytes))
        return 1;
    return read_string(port, &DEVPKEY_Device_BusReportedDeviceDesc, out, bytes);
}

// Returns 1 and writes a NUL-terminated name when the port's USB product string is known.
int kv_usb_port_name(const wchar_t *port_name, wchar_t *out, unsigned len) {
    if (!port_name || !out || len < 2)
        return 0;
    out[0] = 0;
    HDEVINFO set = SetupDiGetClassDevsW(&GUID_DEVCLASS_PORTS, NULL, NULL, DIGCF_PRESENT);
    if (set == INVALID_HANDLE_VALUE)
        return 0;
    int found = 0;
    SP_DEVINFO_DATA info = {.cbSize = sizeof(SP_DEVINFO_DATA)};
    for (DWORD i = 0; !found && SetupDiEnumDeviceInfo(set, i, &info); i++) {
        HKEY key = SetupDiOpenDevRegKey(set, &info, DICS_FLAG_GLOBAL, 0, DIREG_DEV, KEY_READ);
        if (key == INVALID_HANDLE_VALUE)
            continue;
        wchar_t name[64];
        DWORD size = sizeof(name) - sizeof(wchar_t), type = 0;
        LONG status = RegQueryValueExW(key, L"PortName", NULL, &type, (LPBYTE)name, &size);
        RegCloseKey(key);
        if (status != ERROR_SUCCESS || type != REG_SZ)
            continue;
        name[size / sizeof(wchar_t)] = 0;
        if (_wcsicmp(name, port_name) == 0)
            found = bus_name(info.DevInst, out, len);
    }
    SetupDiDestroyDeviceInfoList(set);
    if (found)
        out[len - 1] = 0;
    return found;
}
