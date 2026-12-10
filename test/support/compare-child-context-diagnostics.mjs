// Read-only baseline comparison; uses the operator's existing compiler, never installs peers.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import ts from "/home/radu/code/pi-fleet/node_modules/typescript/lib/typescript.js";
const root = process.cwd();
const config = ts.readConfigFile(path.join(root, "tsconfig.json"), ts.sys.readFile);
const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
const tracked = execFileSync("git", ["ls-files", "*.ts"], { encoding: "utf8" }).trim().split("\n");
const sources = new Map(tracked.map(file => [path.join(root, file), execFileSync("git", ["show", `HEAD:${file}`], { encoding: "utf8" })]));
function diagnostics(baseline) {
 const host = ts.createCompilerHost(parsed.options);
 if (baseline) {
  const original = host.getSourceFile;
  host.getSourceFile = (file, version, onError, shouldCreateNew) => sources.has(file)
   ? ts.createSourceFile(file, sources.get(file), version, true)
   : original(file, version, onError, shouldCreateNew);
 }
 const files = baseline ? parsed.fileNames.filter(file => sources.has(file)) : parsed.fileNames;
 const program = ts.createProgram(files, parsed.options, host);
 return ts.getPreEmitDiagnostics(program).map(d => ({ file: d.file ? path.relative(root, d.file.fileName) : "<config>", code: d.code, message: ts.flattenDiagnosticMessageText(d.messageText, "\n"), line: d.file && d.start !== undefined ? d.file.getLineAndCharacterOfPosition(d.start).line + 1 : null }));
}
const baseline = diagnostics(true), working = diagnostics(false);
const key = d => JSON.stringify([d.file, d.code, d.message]);
const baselineKeys = new Set(baseline.map(key)), workingKeys = new Set(working.map(key));
const introduced = working.filter(d => !baselineKeys.has(key(d))), removed = baseline.filter(d => !workingKeys.has(key(d)));
const changed = execFileSync("git", ["diff", "--name-only"], { encoding: "utf8" }).trim().split("\n");
const result = { compiler: ts.version, baseline, working, introduced, removed, changedFileDiagnostics: working.filter(d => changed.includes(d.file)) };
fs.mkdirSync("validation", { recursive: true });
fs.writeFileSync("validation/child-context-diagnostics.json", JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify({ baseline: baseline.length, working: working.length, introduced: introduced.length, removed: removed.length, changedFileDiagnostics: result.changedFileDiagnostics.map(d => `${d.file}:${d.line} TS${d.code}`) }));
process.exitCode = introduced.length ? 1 : 0;
