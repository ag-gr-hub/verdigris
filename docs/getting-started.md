# Your first project

Use a recent Node.js 22 release (22.13 or later) and Git. From a local checkout, install dependencies, compile TypeScript and put the two equivalent commands, `vg` and `verdigris`, on your path.

```sh
npm install
npm run build
npm link
```

In the workspace you want to remember, initialize a store and record a decision.

```sh
vg init
vg add-project billing "Invoice reconciliation"
vg add-finding billing "Reconcile invoices after settlement" --type decision
vg search settlement --project billing
vg tasks add billing "Check settlement dates"
vg tasks list billing
```

Initialization makes a local Git repository and its first commit using your configured identity. It previews workspace configuration changes. Add `--apply` when you want to install them. Ordinary record commands can create the store before you initialize Git.

Try `vg web --no-open` and open the complete URL printed in the terminal. Select **billing** to inspect its findings. Leave the terminal running while you use the viewer, then press Ctrl+C.

[Next: concepts](concepts.md) · [Install hooks and MCP](hooks.md)
