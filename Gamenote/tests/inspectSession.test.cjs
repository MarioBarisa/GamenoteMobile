const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");
const ts = require("typescript");

function load(path, imports) {
    const source = readFileSync(join(__dirname, "..", path), "utf8");
    const {outputText} = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS}});
    const module = {exports: {}};
    new Function("require", "module", "exports", outputText)(name => {
        assert.ok(name in imports, `Unexpected import: ${name}`);
        return imports[name];
    }, module, module.exports);
    return module.exports;
}

const authSession = load("services/authSession.ts", {});
const expiredSession = {
    access_token: "header.e30.signature",
    refresh_token: "refresh",
    user: {id: "user-1", factors: []},
    expires_at: 1,
};

function loadMfa(getUser) {
    const supabase = {auth: {getUser}};
    return load("services/mfa.ts", {
        "./supabase": {supabase, requireSession: async () => expiredSession, createPasswordCheckClient: () => {}},
        "./authSession": authSession,
    });
}

test("inspectSession dohvaća korisnika bez explicitnog tokena", async () => {
    let requestedWith;
    const mfa = loadMfa(async token => {
        requestedWith = token;
        return {data: {user: {id: "user-1", factors: []}}, error: null};
    });
    const user = await mfa.inspectSession(expiredSession);
    assert.equal(user.id, "user-1");
    assert.equal(requestedWith, undefined);
});

test("inspectSession odbacuje korisnika druge sesije", async () => {
    const mfa = loadMfa(async () => ({data: {user: {id: "user-2", factors: []}}, error: null}));
    await assert.rejects(() => mfa.inspectSession(expiredSession), /session/);
});

test("inspectSession proslijeđuje grešku dohvata", async () => {
    const mfa = loadMfa(async () => ({data: {user: null}, error: {message: "network"}}));
    await assert.rejects(() => mfa.inspectSession(expiredSession));
});
