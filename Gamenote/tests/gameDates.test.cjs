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

test("All initial statuses and all 36 edits respect provenance and blank dates", () => {
    const {GAME_STATUSES, statusChange} = mod.exports;
    const waiting = ["wishlist", "backlog"];
    const closed = ["completed", "dropped"];
    const today = localISODate();
    for (const status of GAME_STATUSES) {
        const first = statusChange({}, status, {}, true);
        assert.equal(first.changes.start_date, waiting.includes(status) ? undefined : today);
        assert.equal(first.changes.end_date, closed.includes(status) ? today : undefined);
        for (const previous of GAME_STATUSES) {
            for (const empty of [null, undefined, ""]) {
                const game = {status: previous, start_date: empty, end_date: empty};
                const {changes} = statusChange(game, status);
                assert.equal(changes.start_date, waiting.includes(previous) && status === "playing" ? today : undefined);
                assert.equal(changes.end_date, closed.includes(status) && previous !== status ? today : undefined);
                const manual = statusChange(game, status, {manualStart: true, manualEnd: true});
                assert.equal(manual.changes.start_date, undefined);
                assert.equal(manual.changes.end_date, undefined);
                assert.equal(gameDate(empty), undefined);
            }
            const game = {status: previous, start_date: today, end_date: "2025-08-03T22:30:00-08:00"};
            assert.deepEqual({...game, ...statusChange(game, status).changes}, {...game, status});
            const automatic = statusChange(first.changes, previous, first.origin);
            const next = {...first.changes, ...automatic.changes};
            if (waiting.includes(previous)) assert.equal(next.start_date, undefined);
            if (closed.includes(status)) assert.equal(next.end_date, today);
        }
    }
});

test("Wall dates survive winter, summer and DST boundaries in UTC, Zagreb and Los Angeles", t => {
    const zone = process.env.TZ;
    t.after(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
    for (const tz of ["Europe/Zagreb", "America/Los_Angeles", "UTC"]) {
        process.env.TZ = tz;
        for (const day of ["2026-01-02", "2026-03-08", "2026-03-29", "2026-07-12", "2026-10-25", "2026-11-01"]) {
            for (const time of ["00:01", "23:59"]) {
                assert.equal(localISODate(new Date(day + "T" + time)), day);
                for (const offset of ["Z", "+02:00", "-08:00"]) {
                    assert.equal(localISODate(gameDate(day + "T" + time + offset)), day);
                }
            }
        }
    }
    assert.equal(gameDate("2026-02-31"), undefined);
});
