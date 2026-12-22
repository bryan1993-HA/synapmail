/**
 * Lets a bench import a `lib/` module exactly as it is written.
 *
 * The app is compiled by a bundler, which resolves `./html` to `./html.ts`; Node's ESM
 * resolver demands the extension. Without this hook, a bench could import a `lib/` module
 * only by forcing it to write its own imports differently from the rest of the code — the
 * bench would dictate the shape of the product it measures, and what is measured would no
 * longer be quite what runs.
 *
 * Import it BEFORE the module under test, so load it first, and load the module under test
 * with `await import(...)`: a static `import` would be resolved before this hook is in place.
 *
 *   import './lib/ts-resolve.mjs'
 *   const { askEngine } = await import('../lib/tagging/engine.ts')
 */
import { registerHooks } from 'node:module'
import { existsSync } from 'node:fs'

const EXTENSIONS = ['.ts', '.tsx', '.mjs', '.js']
// The bundler lets a `lib/` module call `require(...)` (`nodemailer/lib/mail-composer`); Node's
// ESM loader defines no `require` in a `.ts` file loaded as a module. Same net as above: the bench
// learns the bundler's tolerance, the module stays written the way it runs.
const REQUIRE_SHIM = "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);"

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('.') && !/\.[a-z]+$/i.test(specifier)) {
      for (const ext of EXTENSIONS) {
        if (existsSync(new URL(specifier + ext, context.parentURL))) return nextResolve(specifier + ext, context)
      }
    }
    return nextResolve(specifier, context)
  },
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context)
    if (loaded.format !== 'module-typescript' || !url.endsWith('.ts')) return loaded
    const source = typeof loaded.source === 'string' ? loaded.source : Buffer.from(loaded.source).toString()
    if (!/\brequire\(/.test(source) || source.includes('createRequire')) return loaded
    return { ...loaded, source: `${REQUIRE_SHIM}\n${source}` }
  },
})
