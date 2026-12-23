<div align="center">
  <img src="icons/icon128.png" width="96" height="96" alt="SmartHog logo">
  <h1>SmartHog</h1>
  <p><strong>One-time codes and verification links from MailHog and Mailpit, in your browser toolbar.</strong></p>

  <a href="https://github.com/jay-precise/SmartHog/actions/workflows/ci.yml"><img src="https://github.com/jay-precise/SmartHog/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <a href="https://github.com/jay-precise/SmartHog/releases/latest"><img src="https://img.shields.io/github/v/release/jay-precise/SmartHog?label=release" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/jay-precise/SmartHog" alt="MIT license"></a>
  <br>
  <a href="https://github.com/jay-precise/SmartHog/stargazers"><img src="https://img.shields.io/github/stars/jay-precise/SmartHog?style=flat&logo=github&label=stars" alt="GitHub stars"></a>
  <a href="https://github.com/jay-precise/SmartHog/forks"><img src="https://img.shields.io/github/forks/jay-precise/SmartHog?style=flat&logo=github&label=forks" alt="GitHub forks"></a>
  <a href="https://hits.sh/github.com/jay-precise/SmartHog/"><img src="https://hits.sh/github.com/jay-precise/SmartHog.svg?label=visits" alt="Repository visits"></a>
  <a href="https://github.com/jay-precise/SmartHog/releases"><img src="https://img.shields.io/github/downloads/jay-precise/SmartHog/total?label=downloads" alt="Release downloads"></a>

  <p>
    <a href="#install">Install</a> |
    <a href="#settings">Settings</a> |
    <a href="#troubleshooting">Troubleshooting</a> |
    <a href="CONTRIBUTING.md">Contributing</a> |
    <a href="#support-smarthog">Support</a>
  </p>
</div>

![The SmartHog popup with detected codes and links, and an open email](docs/images/screenshot.png)

SmartHog is a Chrome and Firefox extension for developers and testers. It shows your MailHog or Mailpit emails in a
toolbar popup and picks out sign-in codes and verification links. Click the yellow code to copy it, use **Fill** to
type it into the page, or open a link with one click.

## Features

- Works with **MailHog** and **Mailpit** (detected automatically), on any URL: local, Docker, or a shared dev server.
- Supports servers protected with a username and password (HTTP Basic Auth).
- Several servers (for example your local MailHog and the team's shared Mailpit): pick the one to show from the list
  at the top of the popup.
- **Mine** switch: show only emails sent to your own addresses, even on a busy shared inbox.
- Clean previews: quoted-printable and base64 email bodies are decoded before display and OTP scanning.
- Detects common OTP formats near verification wording, including grouped codes (`123 456`, `ABCD-1234`, copied
  without the separator) and uppercase letter codes after "code:".
- Detects verification, reset, confirm and magic sign-in links (unsubscribe and privacy links are skipped).
- Click the yellow code to copy it; **Fill** types it into the code field of the page you are on (also split
  one-digit boxes). Detected links open with one click and have a copy icon.
- Click an email to read it inside the popup (HTML or Text). Scripts in emails never run there, and links
  open in a new tab.
- The bin icon deletes an email: click it, then click **Delete?** to confirm. With **Mine** on, **Delete my emails**
  removes the loaded emails sent to you (asks first).
  **Clear inbox** in Settings deletes everything on the server (asks first; on a shared server this affects everyone).
- Toolbar badge counts new emails with a code or link while the popup is closed, within seconds of their arrival.
  Optional desktop notification with **Copy code** and **Open email** buttons (in Firefox: click the notification
  to copy the code).
- Keyboard shortcut **Alt+Shift+O** copies the latest code (yours only when **Mine** addresses are set). Change it
  with **Change shortcut** in Settings.
- The arrow icon on an email opens that exact message in the MailHog or Mailpit web inbox.
- Search across sender, recipient, subject, preview, code and link; **All** and **Codes and links** filters.
- Refreshes every 5 seconds while the popup is open (can be switched off).

## Install

SmartHog is not in the browser stores yet. Download the zip from the
[latest release](https://github.com/jay-precise/SmartHog/releases/latest) and load it as shown below.

### Chrome

1. Extract the zip to a folder you will keep. Chrome loads the extension from there.
2. Open `chrome://extensions` in Chrome and turn on **Developer mode** (top-right).
3. Click **Load unpacked** and select the folder that contains `manifest.json`.
4. Pin **SmartHog** from the Extensions menu for quick access.

Requires Chrome 116 or newer.

Other Chromium browsers such as Edge and Brave have the same steps on their own extensions page.

### Firefox

1. Extract the zip to a folder on your computer.
2. Open `about:debugging#/runtime/this-firefox` in Firefox.
3. Click **Load Temporary Add-on** and select `manifest.json` in that folder.

Requires Firefox 128 or newer. A temporary add-on is removed when Firefox closes, so repeat step 3 after a restart.
A permanent install needs the add-on to be signed by Mozilla, which is not set up yet.

Differences from Chrome:

- Notifications have no buttons. Click the notification to copy the code.
- Firefox can't give an add-on access to a single port, so access is asked for the whole host (for example
  `https://mail.dev.example.test` on any port).
- To change the shortcut: **Change shortcut** in Settings (Firefox 137+), or `about:addons`, gear icon,
  **Manage Extension Shortcuts**.

## Settings

<details>
<summary>Show the settings page</summary>

![SmartHog settings](docs/images/settings.png)

</details>

With MailHog on `http://localhost:8025` it works right away. For anything else, open **Settings** (gear icon in the
popup):

- **Mail servers**: **Add server** for each inbox you use and give it a **Name**. The popup shows a server list in
  its header when there is more than one. **Remove** deletes a server from the list (not its emails).
- **Server URL**: the address of the web inbox, for example `http://localhost:8026` or `https://mail.dev.example.test`.
  Servers on `localhost` or `127.0.0.1` work on any port without asking. For other addresses the browser asks
  once for access when you click **Save**; access to servers you remove is given back.
- **Username / Password**: only if the server asks for a login. Stored only in this browser (not synced).
- **My email addresses**: one per line, a full address or a domain such as `@my-team.test`. Used by the **Mine** switch.
- **Test connection** shows which server was found and how many emails it holds.
- **New codes**: turn the toolbar badge and the notifications on or off.

**My email addresses** and **New codes** apply to all servers. The badge, notifications and shortcut use the server
selected in the popup.

### Docker and shared servers

- Docker: publish the web port and use it as the Server URL, for example
  `docker run -p 8025:8025 -p 1025:1025 axllent/mailpit` (or `mailhog/mailhog`), then `http://localhost:8025`.
- Shared dev server: use its full address (`https://` works too, also under a sub-path such as
  `https://dev.example.test/mailpit`), add the login if it has one, and set **My email addresses** so **Mine** and
  the shortcut only pick up your own emails.

## How it works

- MailHog: `GET /api/v2/messages` (one request per refresh, content included), `GET /api/v2/search?kind=to` for **Mine**.
- Mailpit: `GET /api/v1/messages` plus `GET /api/v1/message/{id}` for each new email (cached), `GET /api/v1/search` for **Mine**.
- Deleting: MailHog `DELETE /api/v1/messages/{id}` (or all), Mailpit `DELETE /api/v1/messages` with the message IDs.
  Mailpit deletes everything when the ID list is empty, so the extension refuses to send an empty list for a
  single or "my emails" delete.

### Privacy

Emails are processed in your browser. SmartHog sends requests only to the mail servers you add in Settings and has no
analytics. Opening an HTML email can load the remote images in it. Settings, including passwords, stay in this
browser's local storage, unencrypted, and are not synced. Details are in the [privacy policy](PRIVACY.md).

### Opening an email in the web inbox

For MailHog, **Open email** uses a small helper on the MailHog page that calls MailHog's own message-selection function, so the exact
email opens even when it is not on the first inbox page. Mailpit has a direct link for each message.

### Permissions

| Permission | Why |
| --- | --- |
| Access to `localhost` and `127.0.0.1` | Read and delete emails on a local MailHog or Mailpit, on any port. Built in, so local servers need no prompt. |
| Access to other server URLs (optional) | Same, for Docker hosts and shared servers. Asked for when you save that URL. |
| `storage` | Settings and the list of emails already counted for the badge. |
| `clipboardWrite`, `offscreen` | Copy codes, also from the keyboard shortcut and notifications. Firefox has no `offscreen` and ignores it. |
| `activeTab`, `scripting` | **Fill** types the code into the tab you are on, only when you click it. Also opens MailHog emails. |
| `alarms`, `notifications` | The 30-second backup check for the badge, and the optional notifications. |
| `declarativeNetRequestWithHostAccess` | Chrome adds an `Origin` header to delete requests and Mailpit refuses those. The extension removes that header from its own requests only. |

## Troubleshooting

### "Cannot reach the mail server"

- Start MailHog or Mailpit and check that its URL opens in the same browser profile.
- With several servers, check which one is selected at the top of the popup.
- Check the URL in Settings and click **Test connection**.
- "asked for a login": fill in the username and password in Settings.

### "Access needed"

The server's URL has not been allowed yet. Open Settings, click **Save** and choose **Allow**.

### An OTP is not detected

The detector needs a 4-8 character code near OTP/verification wording (code, OTP, PIN, 2FA, login, token and so
on). It intentionally ignores order numbers, phone numbers, dates, prices, ZIP codes, numbers inside URLs and footer
copyright years. The keyword list and rules are in `js/otp.js`.

### Fill says "No code field found on this page"

The page has no visible field that looks like a code field. Click the yellow code to copy it and paste it instead.
Fill cannot run on the browser's own pages (`chrome://`, `about:`) or the add-on stores.

### The badge does not count new codes

Check that **Count new codes on the toolbar icon** is on in Settings. Only emails that arrive after the first check
are counted, and opening the popup clears the badge.

### Notifications arrive late

SmartHog listens to MailHog over a live connection and asks Mailpit for its newest email every 2 seconds. If the
server was restarted or a proxy blocks live connections, a check every 30 seconds takes over and reconnects.

## Development

No packages to install and no build step. Node.js 18 or newer runs the unit tests and a syntax check:

```bash
npm test
npm run check
```

[CONTRIBUTING.md](CONTRIBUTING.md) explains the code layout and how to send a pull request. Changes are listed in
[CHANGELOG.md](CHANGELOG.md). Report security problems as described in [SECURITY.md](SECURITY.md).

## Support SmartHog

If SmartHog saves you time, a star helps other people find it. You can also buy me a coffee:

<a href="https://buymeacoffee.com/jaygajjar.dev"><img src="https://img.shields.io/badge/Buy_me_a_coffee-FFDF4F?style=for-the-badge&logo=buymeacoffee&logoColor=17191c" alt="Buy me a coffee" height="36"></a>

<a href="https://www.star-history.com/#jay-precise/SmartHog&Date"><img src="https://api.star-history.com/svg?repos=jay-precise/SmartHog&type=Date" alt="Star history chart" width="600"></a>

## License

[MIT](LICENSE). Made by [Jay Gajjar](https://www.linkedin.com/in/jaygajjar-dev).

SmartHog is an independent project and is not affiliated with MailHog or Mailpit.
