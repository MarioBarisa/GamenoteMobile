const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const ts = require("typescript");

const source = readFileSync(join(__dirname, "..", "common", "StatusCommons.tsx"), "utf8");
const {outputText} = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX}});
const mod = {exports: {}};
new Function("require", "module", "exports", outputText)(() => ({}), mod, mod.exports);
const {todayISODate, endDateForStatus} = mod.exports;

test("todayISODate returns YYYY-MM-DD", () => {
    assert.match(todayISODate(), /^\d{4}-\d{2}-\d{2}$/);
});

test("endDateForStatus sets today for completed and dropped", () => {
    assert.equal(endDateForStatus("completed"), todayISODate());
    assert.equal(endDateForStatus("dropped"), todayISODate());
});

test("endDateForStatus keeps existing date", () => {
    assert.equal(endDateForStatus("completed", "2024-01-01"), "2024-01-01");
});

test("endDateForStatus leaves other statuses untouched", () => {
    assert.equal(endDateForStatus("playing"), undefined);
    assert.equal(endDateForStatus("paused", "2024-01-01"), "2024-01-01");
});
