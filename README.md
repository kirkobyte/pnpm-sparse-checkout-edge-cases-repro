# pnpm remove drops lockfile entries of projects missing from a sparse checkout

pnpm 12.25.0 fixed [pnpm/pnpm#18465](https://github.com/pnpm/pnpm/issues/18465): `pnpm add` and `pnpm update` on a single project now keep shared lockfile entries for workspace projects that are missing from a sparse checkout. `pnpm remove` was not covered. Running `pnpm remove <dep>` in one project still deletes the `importers` entry (and its catalog entries and packages) of every workspace project whose directory is not on disk.

The `.pnpmfile.mjs` `updateConfig` hook in this repo sets `filter` to the projects present on disk when no filter is given. That protects `remove` while the lockfile is otherwise up to date, but not when the lockfile also needs other updates (here, a new root dependency). Passing the same filter on the command line (`--filter .`) does protect it. Earlier related repro: https://github.com/kirkobyte/pnpm-hook-filter-add-repro

## Reproduction (pnpm 12.25.1)

```sh
git clone https://github.com/kirkobyte/pnpm-remove-sparse-repro
cd pnpm-remove-sparse-repro
git sparse-checkout set packages/app packages/third   # packages/other is no longer on disk
```

### 1. Stale lockfile + remove, with the hook filter

```sh
pnpm pkg set dependencies.ms=2.1.3   # root manifest now differs from the lockfile
cd packages/app
pnpm remove is-number
cd ../..
git diff pnpm-lock.yaml              # importer packages/other and left-pad are gone
git checkout -- . && git clean -fdq  # reset
```

### 2. Same, with the filter on the command line (works)

```sh
pnpm pkg set dependencies.ms=2.1.3
cd packages/app
pnpm remove is-number --filter .
cd ../..
git diff pnpm-lock.yaml              # packages/other is kept
git checkout -- . && git clean -fdq
```

### 3. No filter at all, up-to-date lockfile

```sh
echo 'export const hooks = {};' > .pnpmfile.mjs   # disable the hook
cd packages/app
pnpm remove is-number
cd ../..
git diff pnpm-lock.yaml              # importer packages/other is gone
git checkout -- . && git clean -fdq
```

For contrast, `pnpm add ms@2.1.3` in `packages/app` keeps `packages/other` in all of these setups.
