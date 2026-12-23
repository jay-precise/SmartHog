# Security policy

## Supported versions

Only the [latest release](https://github.com/jay-precise/SmartHog/releases/latest) gets security fixes.

## Report a vulnerability

Please do not open a public issue. Use
[private vulnerability reporting](https://github.com/jay-precise/SmartHog/security/advisories/new) on GitHub and include:

- the SmartHog version, browser and mail server
- steps to reproduce the problem
- what an attacker could do with it

You will get a reply in the advisory, and credit in the release notes if you want it.

## Worth knowing

- Mail server passwords are kept unencrypted in the browser's extension storage on your computer. They are not synced.
- Emails open in a sandboxed frame where scripts cannot run.
- MailHog and Mailpit are development tools. Do not expose them to the internet without a login.
