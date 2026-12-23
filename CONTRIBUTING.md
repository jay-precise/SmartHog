# Contributing to SmartHog

Bug reports, ideas and pull requests are welcome. By taking part you agree to the
[Code of Conduct](CODE_OF_CONDUCT.md).

## Report a bug or suggest a feature

Search the [existing issues](https://github.com/jay-precise/SmartHog/issues) first, then open a new one with the
matching form. If a code was not detected, include the text around it and replace anything private.

Do not report security problems in an issue. See [SECURITY.md](SECURITY.md).

## Set up

You need Node.js 18 or newer. There is nothing to install and no build step.

```bash
git clone https://github.com/jay-precise/SmartHog.git
cd SmartHog
npm test
npm run check
```

Load the folder in your browser as described in the [README](README.md#install), and start a mail server to test with:

```bash
docker run -p 8025:8025 -p 1025:1025 axllent/mailpit
```

After a change, click the reload icon on the extension's card in `chrome://extensions`, or **Reload** in Firefox's
`about:debugging`.

## Where things are

| Path | What it does |
| --- | --- |
| `js/otp.js` | Finds codes and verification links in an email |
| `js/mime.js` | Decodes email bodies |
| `js/providers/` | MailHog and Mailpit APIs |
| `js/http.js`, `js/api.js` | Requests, server detection and loading messages |
| `js/popup.js`, `js/options.js` | Popup and settings page |
| `js/background.js` | Badge, notifications and keyboard shortcut |
| `js/autofill.js` | Types a code into the current page |
| `js/settings.js` | Saved settings |
| `tests/` | Unit tests, using Node's built-in test runner |

## Pull requests

1. Create a branch from `main` and keep the change to one topic.
2. Add or update a test when behaviour changes. For detection rules in `js/otp.js`, add both an email that must match
   and one that must not.
3. Run `npm test` and `npm run check`.
4. Try the change in Chrome, and in Firefox when it touches browser APIs.
5. Add a line under **Unreleased** in [CHANGELOG.md](CHANGELOG.md).

Please keep the project free of runtime dependencies, and do not add requests to any server other than the mail
servers the user has set up. A new permission needs a clear reason in the pull request.

## Release (maintainer)

1. Set the new version in `manifest.json` and `package.json`, and move the **Unreleased** notes in `CHANGELOG.md`
   under it.
2. Commit, then tag and push: `git tag v1.7.2 && git push origin main v1.7.2`.

The release workflow checks the version, runs the tests and publishes the zip with its checksum.
