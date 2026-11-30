import fs from 'node:fs'
import path from 'node:path'

// When no filter is given, limit pnpm to the workspace projects present on
// disk (e.g. in a git sparse checkout).
export const hooks = {
  updateConfig (config) {
    if (config.filter?.length || config.filterProd?.length) return config
    const root = config.workspaceDir ?? config.dir ?? process.cwd()
    const pkgsDir = path.join(root, 'packages')
    const filter = fs.existsSync(pkgsDir)
      ? fs.readdirSync(pkgsDir)
        .filter((name) => fs.existsSync(path.join(pkgsDir, name, 'package.json')))
        .map((name) => `./packages/${name}`)
      : []
    return { ...config, filter }
  },
}
