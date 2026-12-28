# Contributing to CoCreate Apps

Contributions are welcome. Please open an issue or pull request in the CoCreate Apps repository and document user-facing behavior in the README.

## Development

Install dependencies and build the distribution:

```sh
yarn install
yarn build
```

Keep the shared envelope contract consistent across the JavaScript bridge and native hosts. Requests use a canonical `apps.android`, `apps.ios`, or `apps.windows` execute name with the corresponding platform AST property; responses preserve the execute name and request UUID. Browser APIs remain on their standard interfaces rather than being routed through Apps.

Use semantic commit messages so releases can be generated consistently.
