// Next 12's Jest transformer predates TypeScript's "satisfies" syntax.
const ts = require('typescript');

module.exports = {
  process(source, fileName) {
    const compilerOptions = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true };
    return { code: ts.transpileModule(source, { fileName, compilerOptions }).outputText };
  },
};
