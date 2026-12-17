const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const ts = require("typescript");

const source = readFileSync(join(__dirname, "..", "common", "StatusCommons.tsx"), "utf8");
const {outputText} = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX}});
const mod = {exports: {}};
new Function("require", "module", "exports", outputText)(() => ({}), mod, mod.exports);
const {localISODate, gameDate, endDateForStatus, startDateForStatus, endsBeforeStart} = mod.exports;

test("Game dates use the local day on both sides of UTC midnight", t => {
    const original = process.env.TZ;
    t.after(() => {
        if (original === undefined) delete process.env.TZ;
        else process.env.TZ = original;
    });

    const instant = new Date("2026-12-14T23:30:00Z");
    process.env.TZ = "Europe/Zagreb";
    assert.equal(localISODate(instant), "2026-12-15");
    assert.equal(localISODate(new Date(2026, 6, 1, 0, 15)), "2026-07-01");

    process.env.TZ = "America/Los_Angeles";
    assert.equal(localISODate(instant), "2026-12-14");
    assert.equal(localISODate(gameDate("2026-01-02")), "2026-01-02");
    assert.equal(localISODate(gameDate("2026-01-02T00:00:00.000Z")), "2026-01-02");
});

test("endDateForStatus sets today for completed and dropped", () => {
    assert.equal(endDateForStatus("completed"), localISODate());
    assert.equal(endDateForStatus("dropped", ""), localISODate());
});

test("endDateForStatus keeps existing date", () => {
    assert.equal(endDateForStatus("completed", "2024-01-01"), "2024-01-01");
});

test("endDateForStatus leaves other statuses untouched", () => {
    assert.equal(endDateForStatus("playing"), undefined);
    assert.equal(endDateForStatus("paused", "2024-01-01"), "2024-01-01");
});

test("Waiting games retain an empty start for other status changes", () => {
    for (const previous of ["wishlist", "backlog"]) {
        for (const next of ["paused", "completed", "dropped", "backlog", "wishlist"]) {
            assert.equal(startDateForStatus(previous, next), undefined);
        }
    }
});

test("Date order compares calendar days and accepts missing dates", () => {
    assert.equal(endsBeforeStart("2024-02-02T00:00:00.000Z", "2024-02-02"), false);
    assert.equal(endsBeforeStart("2024-02-02", "2024-02-01T00:00:00.000Z"), true);
    assert.equal(endsBeforeStart(undefined, "2024-02-01"), false);
    assert.equal(endsBeforeStart("2024-02-01", undefined), false);
});
