# Security policy

## Supported versions

Security fixes go into the latest release. Verdigris is young, so there are no long-term support branches yet.

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability**. Do not open a public issue for a security problem.

Include the version (`vg --version`), your Node.js version and operating system, what an attacker can do, and the steps to reproduce it. If the problem involves stored data, use a throwaway store with made-up records rather than your real one.

You should get a reply within a week. Once a fix is ready, it is released and credited in the changelog unless you prefer otherwise.

## Scope

Verdigris is a local tool. Its store is plain files readable by your account, and the web viewer listens on loopback behind a per-run token. Issues in that boundary are in scope, for example:

- reaching the viewer's API without the token, or from another origin;
- writing outside the store through a project name, an ID, an import or a hook;
- script injection through stored text in the viewer;
- error messages or output that leak paths or secrets they should not.

What the [security model](docs/security.md) describes as intended, such as a process running as you being able to read your store, is not a vulnerability.
