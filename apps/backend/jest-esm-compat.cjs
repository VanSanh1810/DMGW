const crypto = require('crypto');
const ts = require('typescript');

const TRANSFORM_VERSION = 'v2';

/**
 * Minimal Jest JS transformer so ESM-only dependencies (e.g., @nestjs/* v12 using import.meta.url)
 * execute cleanly under Jest 29 CommonJS runtime without adding Babel or extra dependencies.
 */
module.exports = {
  getCacheKey(sourceText, sourcePath) {
    return crypto
      .createHash('md5')
      .update(TRANSFORM_VERSION)
      .update(sourcePath)
      .update(sourceText)
      .digest('hex');
  },
  process(sourceText, sourcePath) {
    const rewritten = sourceText
      .replace(/\bconst\s+require\s*=\s*createRequire\([^)]*\)\s*;?/g, '/* cjs require provided */')
      .replace(/\bimport\.meta\.url\b/g, "require('url').pathToFileURL(__filename).href");
    const result = ts.transpileModule(rewritten, {
      fileName: sourcePath,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
        allowJs: true,
      },
    });
    return { code: result.outputText };
  },
};
