# Taking turns with ZMK settings apps: the browser extension

[日本語](STUDIO-HANDOFF.md) | **English**

[← README](../README.en.md)

"**Chirakey — ZMK settings app handoff**" is an extension for Chrome, Vivaldi and Edge.

Supported settings app: [DYA Studio](https://studio.dya.cormoran.works/) ("the settings app" below)

> [!TIP]
> [4mple Keeb Studio](https://4mple-keeb-studio.pages.dev/) does not need this extension. In its settings, turn on the option to hand the connection over to Chirakey (「Chirakey と接続を受け渡す」).
> Keeb Studio connects to the WebSocket that Chirakey opens on `127.0.0.1:47321` before it opens the keyboard (`src-tauri/src/studio_ws.rs`). Only connections from Keeb Studio's site are accepted. The first time, Chrome asks for permission to access the local network.
>
> If a settings app without this integration starts using Studio over the same Bluetooth connection, Chirakey notices and disconnects itself (it does not reconnect automatically).

Chirakey gives up the connection when the settings app connects, and reconnects to the same keyboard after the settings app disconnects. The extension is optional. It is loaded from the source, not from a store.

## What happens when switching

- Before the settings app opens a Bluetooth or USB connection, it waits until Chirakey has disconnected.
- While the settings app is in use, the keymap that was already read stays visible. Pressed keys and layers are not followed.
- After the settings app disconnects, its tab closes or it reloads, Chirakey reconnects and reads the keymap again.
- With several tabs connected, Chirakey waits for the last one. Disconnecting in Chirakey cancels the automatic return.
- The demo of the settings app (without a keyboard) does not take the connection.

> [!NOTE]
> There is one connection right for each OS user. Chirakey also waits when the settings app connects to a different keyboard.
>
> Desktop apps (such as the app version of DYA Studio), other sites, other users and other PCs are not covered.

## Setting up

You need a released build of Chirakey 0.15.0 or later, Python 3 and the source of this repository. Windows and Linux support is in development.

1. In the root of the repository, register the connection helper for your browser. Replace `--app` with the location of the app. `plan` only shows what would be registered.

   ```sh
   python3 scripts/studio-browser-host.py plan --browser vivaldi --app '/Applications/Chirakey.app'
   python3 scripts/studio-browser-host.py install --browser vivaldi --app '/Applications/Chirakey.app'
   ```

   Use `--browser chrome` for Chrome and `--browser edge` for Edge. Administrator rights are not needed. Register again if you move the app.

2. Turn on "Developer mode" on the browser's extensions page.

   | Browser | Address |
   | --- | --- |
   | Chrome | `chrome://extensions` |
   | Vivaldi | `vivaldi://extensions` |
   | Edge | `edge://extensions` |

3. Choose "Load unpacked" and select the [`extensions/studio-handoff`](../extensions/studio-handoff) folder. It does not have to be packed as a `.crx`.
4. Reload any open tab of the settings app. Save and disconnect first if you are editing.
5. With Chirakey connected, connect to the keyboard from the settings app. If it is not listed, unlock Studio on the keyboard and search again.
6. Disconnect the settings app and Chirakey comes back by itself.

On Windows, give `--app` the `.exe` of Chirakey. On Linux, give it an executable binary; the temporary path inside an AppImage does not work.

The extension uses the language of the browser.

## Updating and removing

**To update**, disconnect the settings app first. Reload the extension on the extensions page, then reload the tab of the settings app. If the app has moved, register the helper again.

**To remove**, delete the extension on the extensions page and unregister the helper for that browser:

```sh
python3 scripts/studio-browser-host.py uninstall --browser vivaldi
```

Other extensions, pairings and credentials are not removed.

## Permissions and data

The extension runs on `https://studio.dya.cormoran.works/` and has the extension API permission `nativeMessaging`.

It tells the program bundled with Chirakey when a connection starts and ends. It does not read the keymap, key presses, encryption keys or keychain items, and it sends nothing to a server.

The browser shows that the extension can access data on the site. This is for the connect actions of Web Bluetooth and Web Serial.

## If switching does not work

If a change in the settings app or the browser breaks the integration, disconnect the settings app first, turn the extension off, and switch with the disconnect and connect buttons in Chirakey.

Do not disable or reload the extension while the settings app is connected. If the extension loses contact, the settings app's connection is closed; if it cannot confirm that Chirakey has let go, the settings app does not connect.

After the browser was forced to quit, reconnecting may have to wait until the OS releases the Bluetooth or USB connection.

See also: [Chrome Native Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) · [Loading an unpacked extension](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked)
