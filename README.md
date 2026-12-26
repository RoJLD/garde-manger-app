# Garde-manger

What there is to eat at home, the recipes, the dishes of the week and the shopping list, which subtracts what is in stock. An installable web app, in French.

For a household that wants to waste less and stop buying again what it already has. The app is made for a single household first.

## Run it

Node.js 24 or later, and [pnpm](https://pnpm.io).

```bash
pnpm install
pnpm dev      # the address it prints
pnpm test     # the tests; also pnpm typecheck and pnpm lint
```

## Your data

The app keeps its data in `data/`, on the machine that runs it. Git ignores that folder. The files in `fixtures/` are invented.

The code's comments cite an internal specification (`SPEC §…`, `ADR`, `wi-…`) that is not part of this repository.

## License

[PolyForm Noncommercial 1.0.0](LICENSE.md): you may use, change and share this code for any noncommercial purpose.

To use it in a paid product or service, or to sell it, ask for a commercial license first: open an issue in this
repository.

The third-party libraries it installs keep their own licenses.
