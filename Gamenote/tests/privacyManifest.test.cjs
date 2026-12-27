const assert = require("node:assert/strict");
const {execFileSync} = require("node:child_process");
const {cpSync, readFileSync, mkdtempSync, rmSync, symlinkSync} = require("node:fs");
const {tmpdir} = require("node:os");
const {join} = require("node:path");
const {test} = require("node:test");
const {BaseMods, IOSConfig} = require("expo/config-plugins");

const root = join(__dirname, "..");
const {ios} = require("../app.json").expo;

function assertReasons(manifest) {
    const categories = {};
    for (const entry of manifest.NSPrivacyAccessedAPITypes) {
        const type = entry.NSPrivacyAccessedAPIType;
        const reasons = entry.NSPrivacyAccessedAPITypeReasons;
        assert.ok(!Object.hasOwn(categories, type), type);
        assert.ok(Array.isArray(reasons), type);
        categories[type] = [...reasons].sort();
    }
    assert.deepEqual(categories, {
        NSPrivacyAccessedAPICategoryDiskSpace: ["E174.1"],
        NSPrivacyAccessedAPICategoryFileTimestamp: ["3B52.1", "C617.1"],
        NSPrivacyAccessedAPICategorySystemBootTime: ["35F9.1"],
        NSPrivacyAccessedAPICategoryUserDefaults: ["CA92.1"],
    });
}

test("iOS deklarira razloge pristupa samo u manifestu privatnosti", () => {
    assert.equal(ios.infoPlist.NSPrivacyAccessedAPITypes, undefined);
    assertReasons(ios.privacyManifests);
});

test("Expo prebuild uključuje jedan manifest u resurse iOS aplikacije", async context => {
    const project = mkdtempSync(join(tmpdir(), "gamenote-privacy-"));
    context.after(() => rmSync(project, {recursive: true, force: true}));
    for (const path of ["app.json", "app.config.js", "package.json", "assets"]) {
        cpSync(join(root, path), join(project, path), {recursive: true});
    }
    symlinkSync(join(root, "node_modules"), join(project, "node_modules"), "dir");
    execFileSync(process.execPath, [require.resolve("expo/bin/cli"), "prebuild", "--no-install", "--platform", "ios"], {
        cwd: project,
        env: {...process.env, CI: "1", EXPO_OFFLINE: "1", EXPO_NO_DOTENV: "1", EXPO_NO_TELEMETRY: "1"},
        stdio: "pipe",
    });

    const {infoPlist: plist} = BaseMods.getIosModFileProviders();
    const read = name => plist.read(join(project, "ios", "Gamenote", name), {modRequest: {introspect: false}});
    const info = await read("Info.plist");
    assert.equal(info.CFBundleShortVersionString, require("../app.json").expo.version);
    assert.match(info.CFBundleVersion, /^\d+$/);
    assert.equal(info.NSPrivacyAccessedAPITypes, undefined);
    assert.equal(info.ITSAppUsesNonExemptEncryption, ios.infoPlist.ITSAppUsesNonExemptEncryption);
    assert.deepEqual(ios.associatedDomains, ["webcredentials:gamenote.eu"]);
    const entitlements = await read("Gamenote.entitlements");
    assert.deepEqual(entitlements["com.apple.developer.associated-domains"], ios.associatedDomains);
    for (const language of ["en", "hr"]) {
        const strings = readFileSync(join(project, "ios", "Gamenote", "Supporting", language + ".lproj", "InfoPlist.strings")).toString();
        for (const [key, value] of Object.entries(require("../app.json").expo.locales[language])) {
            assert.ok(info[key]);
            assert.ok(strings.includes(key) && strings.includes(String(value)));
        }
    }
    assertReasons(await read("PrivacyInfo.xcprivacy"));
    const xcode = IOSConfig.XcodeUtils.getPbxproj(project);
    const target = IOSConfig.XcodeUtils.getApplicationNativeTarget({project: xcode, projectName: "Gamenote"});
    const resources = xcode.pbxResourcesBuildPhaseObj(target.uuid).files;
    assert.equal(resources.filter(file => file.comment === "PrivacyInfo.xcprivacy in Resources").length, 1);
});

test("Produkcijska konfiguracija odbija prazne i privatne ključeve bez ispisa vrijednosti", () => {
    const config = join(root, "app.config.js");
    const env = {
        EAS_BUILD_PROFILE: "production",
        SUPABASE_URL: "https://demo.supabase.co",
        SUPABASE_ANON_KEY: "sb_publishable_fake_public_value",
        GAMENOTE_API_KEY: "public-client-key",
    };
    const check = changes => execFileSync(process.execPath, ["--input-type=module", "-e",
        "import {pathToFileURL} from 'node:url'; const {default: run} = await import(pathToFileURL(process.argv[1])); run({config: {}});", config],
        {env: {...env, ...changes}, stdio: "pipe"});
    check({});
    for (const changes of [{SUPABASE_URL: ""}, {SUPABASE_ANON_KEY: "sb_secret_hidden"}, {GAMENOTE_API_KEY: ""}]) {
        assert.throws(() => check(changes), error => {
            assert.doesNotMatch(error.stderr.toString(), /sb_secret_hidden|public-client-key/);
            return true;
        });
    }
});

test("EAS SHA je odvojen od verzije i nativnog broja builda", () => {
    const load = require("./loadGameModule.cjs");
    const expo = require("../app.json").expo;
    const eas = require("../eas.json");
    assert.equal(eas.cli.appVersionSource, "remote");
    assert.equal(eas.build.production.autoIncrement, true);
    const config = hash => JSON.parse(execFileSync(process.execPath, [
        require.resolve("expo/bin/cli"), "config", "--type", "public", "--json",
    ], {cwd: root, env: {...process.env, EXPO_NO_DOTENV: "1", EXPO_OFFLINE: "1", EAS_BUILD: "true",
        EAS_BUILD_GIT_COMMIT_HASH: hash, EAS_BUILD_PROFILE: "preview"}, encoding: "utf8"}));
    const built = config("a1b2c3d" + "0".repeat(33));
    assert.equal(built.version, expo.version);
    assert.equal(built.ios.buildNumber, expo.ios.buildNumber);
    assert.equal(built.extra.gitCommit, "a1b2c3d");
    /** @returns {typeof import("../constants/appInfo")} */
    const info = expoConfig => load("constants/appInfo.ts", {
        "expo-constants": {__esModule: true, default: {expoConfig, platform: {ios: {buildNumber: "42"}}}},
    });
    assert.equal(info(built).appBuild, "42 · a1b2c3d");
    assert.equal(info({...built, version: "2.3.4"}).appVersion, "2.3.4");
    assert.equal(info(config("")).appBuild, "42");
    assert.equal(info({...built, extra: {gitCommit: {}}}).appBuild, "42");
});
