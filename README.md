# pnpm: lockfile entries of projects missing from a sparse checkout are dropped or left stale

This repo shows how several pnpm 12.25.1 commands handle the shared `pnpm-lock.yaml` when some workspace projects are not on disk, as in a git sparse checkout. The workspace has three projects:

- `packages/app` depends on `is-number` via `catalog:`
- `packages/third` has no dependencies
- `packages/other` depends on `left-pad` via `catalog:`. It is excluded from the sparse checkout.

`.pnpmfile.mjs` has an `updateConfig` hook. When neither `filter` nor `filterProd` is set, it sets `filter` to the `packages/*` projects on disk. The committed lockfile was generated with all projects on disk.

## Setup

```sh
git clone https://github.com/kirkobyte/pnpm-sparse-checkout-edge-cases-repro
cd pnpm-sparse-checkout-edge-cases-repro
git sparse-checkout set packages/app packages/third   # packages/other is no longer on disk
pnpm --version                                        # 12.25.1
```

Run all commands from the repo root. Reset between cases with:

```sh
git sparse-checkout set packages/app packages/third && git checkout -- . && git clean -fdq && rm -rf node_modules packages/*/node_modules
```

In the diffs, ignore the `packageManagerDependencies` document at the top of the lockfile.

## 1. `pnpm remove` with a stale lockfile drops off-disk importers

The lockfile is stale when another manifest changed since it was written. Here the root manifest gains a dependency. No filter is used: the hook is replaced, and the lockfile regenerated so it matches the replaced hook.

```sh
git sparse-checkout disable
echo 'export const hooks = {};' > .pnpmfile.mjs      # no filter
pnpm install --lockfile-only && git commit -qam 'empty hook'   # lockfile matches the empty hook
git sparse-checkout set packages/app packages/third

pnpm pkg set dependencies.ms=2.1.3                   # lockfile is now stale; pnpm-lock.yaml unchanged
(cd packages/app && pnpm remove is-number)
git diff pnpm-lock.yaml
```

Look for: `importers['packages/other']` is removed, along with the `left-pad` catalog entry and the `left-pad@1.3.0` package and snapshot. Undo the commit afterwards with `git reset --hard HEAD~1`.

In the same stale state, `pnpm add left-pad@1.3.0` and `pnpm update is-number` in `packages/app` keep `packages/other` ([#18465](https://github.com/pnpm/pnpm/issues/18465)). With the lockfile up to date (skip `pnpm pkg set`), `remove` keeps it too.

## 2. A filter from the `updateConfig` hook does not prevent case 1; the same filter on the CLI does

With the repo's hook, which sets `filter` to the on-disk projects:

```sh
pnpm pkg set dependencies.ms=2.1.3                   # lockfile is now stale
(cd packages/app && pnpm remove is-number)
git diff pnpm-lock.yaml
```

Look for: `importers['packages/other']` is removed. Editing the hook's code (not only its comments) also makes the lockfile stale, through `pnpmfileChecksum`, and gives the same result. Running `pnpm remove is-number --filter .` in `packages/app`, or `pnpm remove is-number --filter app` from the root, keeps `packages/other`.

## 3. Catalog change for an off-disk project: the lockfile is inconsistent and `--frozen-lockfile` accepts it

```sh
sed -i.bak 's/left-pad: 1.3.0/left-pad: 1.2.0/' pnpm-workspace.yaml && rm pnpm-workspace.yaml.bak
pnpm install --lockfile-only
git diff pnpm-lock.yaml                              # catalogs.default.left-pad is now 1.2.0
grep -A4 'packages/other:' pnpm-lock.yaml            # still specifier 'catalog:', version 1.3.0
git sparse-checkout disable                          # full checkout, as in CI
pnpm install --frozen-lockfile                       # passes
grep '"version"' packages/other/node_modules/left-pad/package.json   # 1.3.0
pnpm install --frozen-lockfile --lockfile-only       # passes
pnpm install                                         # passes, lockfile still has 1.3.0
```

Look for: `catalogs` says 1.2.0, but `packages/other` stays at 1.3.0. Every check passes, and 1.3.0 is installed. Even a plain `pnpm install` in the full checkout does not fix it. If you reset, disable the sparse checkout first, and then change the catalog, `pnpm install --lockfile-only` gives `packages/other` 1.2.0.

## 4. Override change for an off-disk project is not applied

```sh
printf 'overrides:\n  left-pad: 1.1.3\n' >> pnpm-workspace.yaml
pnpm install --lockfile-only
git diff pnpm-lock.yaml                              # only the overrides block is added
git sparse-checkout disable
pnpm install --frozen-lockfile                       # ERR_PNPM_OUTDATED_LOCKFILE
```

Look for: `packages/other` keeps `catalog:` and 1.3.0. In the full checkout, `--frozen-lockfile` (with or without `--lockfile-only`) fails with `left-pad (lockfile: catalog:, manifest: 1.1.3)`, so this one is caught. `pnpm install` in the full checkout sets it to 1.1.3.

## 5. Deleted or renamed on-disk projects stay in the lockfile

```sh
rm -rf packages/third
pnpm install --lockfile-only
git diff pnpm-lock.yaml                              # no change: packages/third is kept
```

Look for: `importers['packages/third']` remains. After `git sparse-checkout disable && rm -rf packages/third`, `pnpm install --frozen-lockfile` accepts this lockfile. Any install with the hook filter keeps the importer, even in a full checkout. Only an unfiltered install (`echo 'export const hooks = {};' > .pnpmfile.mjs`) removes it. A rename (`mv packages/third packages/renamed`, then `pnpm install --lockfile-only`) adds `packages/renamed` and keeps `packages/third`.

## 6. `pnpm link <dir>` drops off-disk importers, even with `--filter .`

```sh
mkdir -p /tmp/linked-pkg && echo '{"name":"linked","version":"1.0.0"}' > /tmp/linked-pkg/package.json
(cd packages/app && pnpm link /tmp/linked-pkg)       # or: pnpm link /tmp/linked-pkg --filter .
git diff pnpm-lock.yaml
```

Look for: `importers['packages/other']` is removed. A `linked` override and dependency are added.

## 7. Unfiltered recursive commands prune off-disk importers (context)

```sh
echo 'export const hooks = {};' > .pnpmfile.mjs
pnpm prune                                           # or: pnpm update -r is-number
git diff pnpm-lock.yaml
```

Look for: `packages/other` is removed. This matches the documented behavior of unfiltered installs. With the hook filter, both commands keep it.

## 8. The `updateConfig` hook cannot see `--lockfile-only` or `-w`

```sh
cat > .pnpmfile.mjs <<'EOF'
import fs from 'node:fs'
export const hooks = { updateConfig (c) { fs.writeFileSync(`/tmp/cfg-${process.env.TAG}.json`, JSON.stringify(c, null, 2)); return c } }
EOF
TAG=plain pnpm install; TAG=lo pnpm install --lockfile-only; TAG=w pnpm install -w
diff /tmp/cfg-plain.json /tmp/cfg-lo.json; diff /tmp/cfg-plain.json /tmp/cfg-w.json
```

Look for: no differences, apart from object key order. The hook can see `extraEnv.npm_command` (`install`, `add`, `update`, `remove`, `prune`, `link`), `filter`, and `filterProd`. It cannot tell `install --lockfile-only` or `install -w` apart from `install`.
