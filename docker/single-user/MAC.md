# Run the HumanLayer daemon at login on a Mac

From the checkout on the Mac, run the installer as the signed-in macOS user.

```sh
bun install --frozen-lockfile --ignore-scripts --filter '@humanlayer/riptide-daemon'
bun --no-env-file docker/single-user/connect.ts https://example.org --install
```

Use the site URL in place of `https://example.org`. Sign in to the page that opens, choose the organization, enter the terminal code, and name the device. Check the box to approve access after logout and server restarts. The installer saves the device credential to your Mac Keychain and loads a LaunchAgent. You can close Terminal after the installer reports the service is loaded.

The daemon starts when you log in and restarts if it exits. It runs with your macOS user permissions. Keep the checkout on the Mac and make sure the server is reachable.

Check the service and locate its log from the checkout.

```sh
bun --no-env-file docker/single-user/connect.ts https://example.org --status
```

Run the installer from Terminal in your signed-in desktop session, without `sudo`. When replacing a loaded service, the installer waits for launchd to unload it and retries a transient error 5. If the error persists, the installer prints the path of the plist and the command to inspect its launchd state. The daemon appears in **Hosts** once it connects.

Run this command to remove the service and Keychain entry.

```sh
bun --no-env-file docker/single-user/connect.ts https://example.org --uninstall
```

Open the server's `/pair` page and revoke the device to invalidate its credential. Revocation also works when the Mac is offline. To pair again after revocation, uninstall and rerun the installer.

Omit `--install` for a temporary foreground connection that ends when you sign out or the browser session expires.
