const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {setTimeout: tick} = require("node:timers/promises");
const {test} = require("node:test");
const ts = require("typescript");

function load(path, imports = {}) {
    const source = readFileSync(join(__dirname, "..", path), "utf8");
    const {outputText} = ts.transpileModule(source, {
        fileName: path,
        compilerOptions: {module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX},
    });
    const module = {exports: {}};
    new Function("require", "module", "exports", outputText)(name => {
        assert.ok(name in imports, `Unexpected import: ${name}`);
        return imports[name];
    }, module, module.exports);
    return module.exports;
}

const authSession = load("services/authSession.ts");
const totp = (id, status = "verified") => ({id, status, factor_type: "totp"});
const noError = data => ({data, error: null});
const signedSession = (aal = "aal1", userId = "player", id = "session1") => ({
    user: {id: userId, email: `${userId}@example.test`},
    access_token: `header.${Buffer.from(JSON.stringify({aal, session_id: id})).toString("base64url")}.signature`,
});

function authFixture({session = signedSession(), factors = []} = {}) {
    const calls = [];
    let notify;
    const user = () => ({...session.user, factors});
    const emit = (event, next = session) => {
        session = next;
        notify?.(event, next);
    };
    const auth = {
        initialize: async () => {},
        startAutoRefresh: async () => {},
        stopAutoRefresh: async () => {},
        onAuthStateChange: callback => {
            notify = callback;
            return {data: {subscription: {unsubscribe: () => { notify = undefined; }}}};
        },
        getSession: async () => noError({session}),
        getUser: async () => noError({user: user()}),
        refreshSession: async () => {
            calls.push("refresh");
            emit("TOKEN_REFRESHED");
            return noError({session});
        },
        signOut: async params => {
            calls.push(["signOut", params]);
            emit("SIGNED_OUT", null);
            return noError({});
        },
        updateUser: async attributes => {
            calls.push(["updatePassword", attributes]);
            return noError({user: user()});
        },
        mfa: {
            enroll: async params => {
                calls.push(["enroll", params]);
                factors = [...factors, totp("mobile", "unverified")];
                return noError({id: "mobile", totp: {secret: "FAKE"}});
            },
            challenge: async params => {
                calls.push(["challenge", params]);
                return noError({id: "fresh-challenge"});
            },
            verify: async params => {
                calls.push(["verify", params]);
                if (params.code !== "012345") return {error: {code: "mfa_verification_failed"}};
                factors = factors.map(factor => factor.id === params.factorId ? {...factor, status: "verified"} : factor);
                emit("MFA_CHALLENGE_VERIFIED", signedSession("aal2", session.user.id, authSession.sessionClaims(session).session_id));
                return noError(session);
            },
            unenroll: async params => {
                calls.push(["unenroll", params]);
                factors = factors.filter(factor => factor.id !== params.factorId);
                return noError(null);
            },
        },
    };
    const client = {
        supabase: {auth},
        requireSession: async expected => {
            if (!authSession.sameSession(expected, session)) throw new Error("session");
            return session;
        },
        createPasswordCheckClient: () => ({
            auth: {
                signInWithPassword: async params => {
                    calls.push(["passwordCheck", params]);
                    return params.password === "correct" ? noError({user: user()}) : {error: {code: "invalid_credentials"}};
                },
                signOut: async params => calls.push(["signOutPasswordCheck", params]),
            },
        }),
    };
    const mfa = load("services/mfa.ts", {"./supabase": client, "./authSession": authSession});
    return {
        emit, client, mfa, calls, user,
        emitOfflineStartup: () => notify("INITIAL_SESSION", null),
        setFactors: next => { factors = next; },
    };
}

function mountAuth(context, fixture, source = "cloud") {
    const hooks = [];
    let index = 0;
    const react = {
        createContext: () => ({Provider: Symbol("AuthContext")}),
        useState: initial => {
            const slot = index++;
            if (!hooks[slot]) hooks[slot] = {value: initial};
            return [hooks[slot].value, value => { hooks[slot].value = value; }];
        },
        useRef: initial => hooks[index++] ??= {current: initial},
        useCallback: callback => hooks[index++] ??= callback,
        useEffect: effect => { hooks[index++] ??= {cleanup: effect()}; },
    };
    const {AuthProvider} = load("context/auth.tsx", {
        react,
        "react/jsx-runtime": {jsx: (_type, props) => props},
        "react-native": {AppState: {currentState: "active", addEventListener: (_, listener) => {
            fixture.appState = listener;
            return {remove() {}};
        }}},
        "@/services/supabase": fixture.client,
        "@/services/authSession": authSession,
        "@/services/mfa": fixture.mfa,
        "@/context/settings": {
            isCloudSourceAvailable: () => source === "cloud",
            useSettings: () => ({localSettingsLoaded: true, activeSource: source}),
        },
        "@/services/supabaseAuth": load("services/supabaseAuth.ts", {"./supabase": fixture.client, "./authSession": authSession}),
    });
    context.after(() => hooks.forEach(hook => hook.cleanup?.()));
    const render = () => {
        index = 0;
        return AuthProvider({children: null}).value;
    };
    render();
    return render;
}

async function waitForPhase(render, phase) {
    for (let attempt = 0; attempt < 50 && render().phase !== phase; attempt++) {
        await tick(10);
    }
    assert.equal(render().phase, phase);
}

test("An offline startup retries the saved session without bypassing MFA or becoming a guest", async context => {
    const fixture = authFixture({factors: [totp("web")]});
    const auth = fixture.client.supabase.auth;
    auth.getSession = async () => ({data: {session: null}, error: new Error("offline")});
    const render = mountAuth(context, fixture);
    fixture.emit("INITIAL_SESSION", null);
    await waitForPhase(render, "error");
    assert.equal(render().loggedIn, false);
    const saved = signedSession();
    auth.getSession = async () => noError({session: saved});
    auth.getUser = async () => noError({user: {...saved.user, factors: [totp("web")]}});
    await render().refreshSecurity();
    await waitForPhase(render, "mfa");
    assert.deepEqual(fixture.calls, []);
});

test("Cancelling offline recovery clears persisted credentials before guest access and restart", async context => {
    const fixture = authFixture();
    const auth = fixture.client.supabase.auth;
    const readStored = auth.getSession;
    const signOut = auth.signOut;
    const offline = new Error("offline");
    auth.getSession = async () => ({data: {session: null}, error: offline});
    const render = mountAuth(context, fixture);
    fixture.emitOfflineStartup();
    await waitForPhase(render, "error");
    assert.ok((await readStored()).data.session);

    auth.signOut = async () => ({error: new Error("storage")});
    await assert.rejects(render().cancelSignIn(), /storage/);
    assert.equal(render().phase, "error");

    auth.signOut = async options => {
        await signOut(options);
        return {error: offline};
    };
    await render().cancelSignIn();
    assert.deepEqual(fixture.calls, [["signOut", {scope: "local"}]]);
    assert.equal(render().phase, "guest");
    auth.getSession = readStored;
    const stored = (await auth.getSession()).data.session;
    assert.equal(stored, null);
    const restarted = authFixture({session: stored});
    const next = mountAuth(context, restarted);
    restarted.emit("INITIAL_SESSION");
    await waitForPhase(next, "guest");
});

test("Foreground verification uses the renewed token and ignores a late initial null", async context => {
    const fixture = authFixture();
    const auth = fixture.client.supabase.auth;
    const lifecycle = [];
    auth.startAutoRefresh = async () => lifecycle.push("start");
    auth.stopAutoRefresh = async () => lifecycle.push("stop");
    const render = mountAuth(context, fixture);
    fixture.emit("INITIAL_SESSION");
    await waitForPhase(render, "ready");
    fixture.appState("background");
    const renewed = signedSession();
    renewed.access_token += "new";
    const tokens = [];
    auth.getSession = async () => noError({session: renewed});
    auth.getUser = async token => {
        tokens.push(token);
        return noError({user: renewed.user});
    };
    fixture.appState("active");
    for (let i = 0; i < 50 && !tokens.length; i++) await tick(10);
    assert.deepEqual(lifecycle, ["start", "stop", "start"]);
    assert.deepEqual(tokens, [renewed.access_token]);
    fixture.emit("INITIAL_SESSION", null);
    assert.equal(render().session, renewed);
});

test("An offline foreground refresh keeps the verified account until a real sign-out", async context => {
    const fixture = authFixture();
    const render = mountAuth(context, fixture);
    fixture.emit("INITIAL_SESSION");
    await waitForPhase(render, "ready");
    const previous = render().session;
    fixture.client.supabase.auth.getSession = async () => ({data: {session: null}, error: new Error("offline")});
    fixture.appState("background");
    fixture.appState("active");
    await tick(10);
    assert.equal(render().session, previous);
    assert.equal(render().phase, "ready");
    fixture.emit("SIGNED_OUT", null);
    assert.equal(render().phase, "guest");
});

test("A late foreground response cannot undo sign-out", async context => {
    const fixture = authFixture();
    const render = mountAuth(context, fixture);
    fixture.emit("INITIAL_SESSION");
    await waitForPhase(render, "ready");
    const pending = Promise.withResolvers();
    fixture.client.supabase.auth.getSession = () => pending.promise;
    fixture.appState("active");
    fixture.emit("SIGNED_OUT", null);
    pending.resolve(noError({session: signedSession()}));
    await tick(10);
    assert.equal(render().phase, "guest");
});

test("Cold AAL1 session stays private while checking and until TOTP verification", async context => {
    const session = signedSession();
    const fixture = authFixture({session, factors: [totp("web")]});
    const render = mountAuth(context, fixture);
    assert.equal(render().phase, "starting");
    fixture.emit("INITIAL_SESSION");
    assert.equal(render().loggedIn, false);
    assert.equal(render().session, null);
    await waitForPhase(render, "mfa");
    assert.equal(render().phase, "mfa");
    assert.equal(render().user, null);
    assert.equal(render().totpFactors[0].id, "web");
    await render().verifySignIn("web", "012345");
    await waitForPhase(render, "ready");
    assert.equal(render().phase, "ready");
    assert.ok(authSession.sameSession(render().session, session));
});

test("Retrying a failed check of a pending TOTP session still requires TOTP", async context => {
    const fixture = authFixture({factors: [totp("web")]});
    const auth = fixture.client.supabase.auth;
    const getUser = auth.getUser;
    const render = mountAuth(context, fixture);
    fixture.emit("INITIAL_SESSION");
    await waitForPhase(render, "mfa");

    auth.getUser = async () => { throw new Error("offline"); };
    fixture.emit("TOKEN_REFRESHED");
    await waitForPhase(render, "error");
    assert.equal(render().session, null);

    auth.getUser = getUser;
    await render().refreshSecurity();
    await waitForPhase(render, "mfa");
    assert.equal(render().loggedIn, false);
});

test("Cancelling a failed startup check clears the local session while offline", async context => {
    const fixture = authFixture();
    fixture.client.supabase.auth.getUser = async () => { throw new Error("offline"); };
    fixture.client.requireSession = async () => { throw new Error("offline"); };
    const render = mountAuth(context, fixture);
    fixture.emit("INITIAL_SESSION");
    await waitForPhase(render, "error");

    await render().cancelSignIn();
    assert.deepEqual(fixture.calls.at(-1), ["signOut", {scope: "local"}]);
    assert.equal(render().phase, "guest");
    assert.equal(render().session, null);
});

test("The router blocks private deep links and tab mounts until the pending session is verified", () => {
    const element = (type, props) => ({type, props});
    const Protected = Symbol("Protected");
    const Screen = Symbol("Screen");
    const auth = {phase: "starting", loggedIn: false, user: null};
    const local = {localModeEnabled: false, activeSource: "cloud", canEditLibrary: false};
    const style = {background: "white", accent: "blue"};
    const {default: RootLayout, unstable_settings} = load("app/_layout.tsx", {
        "@/context/recap": {RecapProvider: "recap"},
        "@/context/gallery": {GalleryProvider: "gallery"},
        react: {useEffect() {}, useRef: value => ({current: value})},
        "react/jsx-runtime": {jsx: element, jsxs: element},
        "react-native": {ActivityIndicator: "activity", View: "view"},
        "expo-splash-screen": {async preventAutoHideAsync() {}},
        "expo-router": {Stack: {Protected, Screen}},
        "react-i18next": {useTranslation: () => ({t: key => key})},
        "@/context/GroupsContext": {GroupsProvider: "groups"},
        "@/context/theme": {ThemeProvider: "theme", useTheme: () => ({themeColors: style})},
        "@/context/settings": {SettingsProvider: "settings", useSettings: () => ({tcgMode: false, tcgSettingsLoaded: true})},
        "@/context/UserGamesContext": {UserGamesProvider: "games"},
        "@/services/foilTextures": {},
        "@/context/localMode": {LocalModeProvider: "local", useLocalMode: () => local},
        "@/context/TCGMotion": {TCGMotionProvider: "motion"},
        "@/context/auth": {AuthProvider: "auth", useAuth: () => auth},
        "@/constants/navigationTheme": {useNavigationTheme: () => ({}), useGameDetailsOptions: () => ({})},
        "@/components/ErrorBoundary": "boundary",
        "@/utils/i18n": {},
    });
    const rootNavigator = RootLayout().props.children.props.children.props.children.props.children.type;
    const gamesProvider = rootNavigator().props.children.props.children;
    assert.equal(gamesProvider.type, "games");
    const appContent = gamesProvider.props.children.props.children.props.children.type;
    assert.equal(appContent().type, "view");

    assert.equal(unstable_settings.anchor, "index");
    const availableRoutes = () => appContent().props.children.props.children.flatMap(child => {
        if (child.type !== Protected) return [child];
        return child.props.guard ? [child.props.children].flat() : [];
    }).filter(child => child.type === Screen);

    local.switchingToCloud = true;
    local.activeSource = "local";
    const switchingRoutes = availableRoutes().map(route => route.props.name);
    assert.ok(switchingRoutes.includes("(tabs)"));
    for (const route of ["addGroupModal", "modalEditGroups", "addGameModal", "modalEdit"]) {
        assert.ok(!switchingRoutes.includes("(modals)/" + route));
    }
    assert.ok(!switchingRoutes.includes("settings"));
    assert.ok(!switchingRoutes.includes("(modals)/manageAccountModal"));
    assert.ok(!switchingRoutes.includes("(modals)/shareProfileModal"));
    local.activeSource = "cloud";
    local.switchingToCloud = false;
    for (const phase of ["checking", "mfa", "error"]) {
        auth.phase = phase;
        const routes = availableRoutes();
        assert.deepEqual(routes.map(child => child.props.name), ["index", "(modals)/mfaSignInModal"]);
        assert.equal(routes[1].props.options.presentation, "modal");
    }
    auth.phase = "guest";
    const editors = ["addGroupModal", "modalEditGroups", "addGameModal", "modalEdit"];
    const guestRoutes = availableRoutes().map(route => route.props.name);
    for (const editor of editors) assert.ok(!guestRoutes.includes("(modals)/" + editor));
    assert.ok(guestRoutes.includes("settings"));
    assert.ok(guestRoutes.includes("(modals)/registerModal"));
    assert.ok(guestRoutes.includes("(tabs)"));
    assert.ok(!availableRoutes().some(route => route.props.name === "(modals)/shareProfileModal"));
    auth.phase = "ready";
    auth.loggedIn = true;
    local.canEditLibrary = true;
    const cloudRoutes = availableRoutes().map(route => route.props.name);
    assert.ok(!cloudRoutes.includes("(modals)/registerModal"));
    assert.ok(cloudRoutes.includes("(modals)/onboardingModal"));
    for (const editor of editors) assert.ok(cloudRoutes.includes("(modals)/" + editor));
    assert.ok(cloudRoutes.includes("(tabs)"));
    for (const route of ["game", "catalog", "gallery"]) assert.ok(cloudRoutes.includes(route));
    const shareModal = availableRoutes().find(route => route.props.name === "(modals)/shareProfileModal");
    const totpModal = availableRoutes().find(route => route.props.name === "(modals)/totpSettingsModal");
    assert.equal(shareModal.props.options.headerShown, false);
    assert.equal(totpModal.props.options.headerShown, true);
    local.localModeEnabled = true;
    local.activeSource = "local";
    auth.phase = "guest";
    auth.loggedIn = false;
    const localRoutes = availableRoutes().map(route => route.props.name);
    for (const editor of editors) assert.ok(localRoutes.includes("(modals)/" + editor));
    assert.ok(localRoutes.includes("(tabs)"));
    assert.ok(localRoutes.includes("settings/local-mode"));
    assert.ok(localRoutes.includes("(modals)/localModeOnboarding"));
    assert.ok(!localRoutes.includes("(modals)/shareProfileModal"));
    assert.ok(!localRoutes.includes("(modals)/registerModal"));
});

test("Profile switching keeps the groups provider and rejects all guest writes", async () => {
    let activeSource = "cloud";
    const Provider = Symbol("groups context");
    const stack = Symbol("stack");
    const {GroupsProvider} = load("context/GroupsContext.tsx", {
        react: {
            createContext: () => ({Provider}),
            useRef: current => ({current}),
            useMemo: callback => callback(),
            useCallback: callback => callback,
            useState: initial => [initial(), () => {}],
            useEffect() {},
        },
        "react/jsx-runtime": {jsx: (type, props) => ({type, props})},
        "@/context/localMode": {useLocalMode: () => ({activeSource, document: {groups: [{id: "offline"}], game_groups: []}})},
        "@/context/auth": {useAuth: () => ({loggedIn: false})},
        "@/constants/PLACEHOLDER_GROUPS.TSX": {MOCK_GROUPS: [{id: "demo"}], MOCK_GAME_GROUPS: []},
        "@/services/localData": {LOCAL_USER_ID: "local"},
        "@/services/supabase": {},
        "@/services/groupsApi": {},
        "@/hooks/useUserGames": {useUserGames: () => ({confirmedGames: []})},
    });

    for (const [source, id] of [["cloud", "demo"], ["local", "offline"], ["cloud", "demo"]]) {
        activeSource = source;
        const result = GroupsProvider({children: stack});
        assert.equal(result.type, Provider);
        assert.equal(result.props.children, stack);
        assert.equal(result.props.value.groups[0].id, id);
        if (source === "cloud") {
            const groups = result.props.value;
            await assert.rejects(groups.addGroup({name: "new"}), /session/);
            await assert.rejects(groups.updateGroup(id, {name: "changed"}), /session/);
            await assert.rejects(groups.removeGroup(id), /session/);
            await assert.rejects(groups.addGameToGroup("0", id), /session/);
            await assert.rejects(groups.removeGameFromGroup("0", id), /session/);
        }
    }
});

test("Native tabs handle welcome dismissal, measured iOS 27 layout and profile changes", async context => {
    context.mock.timers.enable({apis: ["setTimeout"]});
    const routes = [];
    let focused = true;
    let seen = false;
    let activeSource = "cloud";
    let hasLayout = false;
    const refs = [];
    let refIndex = 0;
    const actions = [];
    const navigation = {
        getRootState: () => ({routes: [{name: "(tabs)", state: {routes: [
            {state: {key: "home", routes: [{name: "index"}, {name: "details"}], index: 1}},
            {state: {key: "profile", routes: [{name: "index"}], index: 0}},
        ]}}]}),
        dispatch: action => actions.push(action),
    };
    const NativeTabs = {Trigger: {Label: "label", Icon: "icon", Badge: "badge"}};
    const jsx = (type, props) => ({type, props});
    const {default: TabsLayout} = load("app/(tabs)/_layout.tsx", {
        react: {
            useState: () => [hasLayout, value => { hasLayout = value; }],
            useRef: value => {
                const index = refIndex++;
                return refs[index] ?? (refs[index] = {current: value});
            },
            useLayoutEffect: effect => effect(),
            useEffect: effect => effect(),
        },
        "react/jsx-runtime": {jsx, jsxs: jsx},
        "expo-router": {
            useSegments: () => focused ? ["(tabs)", "home"] : ["(modals)", "onboardingModal"],
            useNavigationContainerRef: () => navigation, useIsFocused: () => focused,
            router: {push: route => routes.push(route), navigate: route => routes.push(route)},
        },
        "expo-router/native-tabs": {NativeTabs},
        "expo-router/react-navigation": {StackActions: {popTo: name => ({type: "POP_TO", name})}},
        "react-native": {Platform: {OS: "ios", Version: "27.1.2"}, View: "view"},
        "expo-haptics": {},
        "@/context/settings": {useSettings: () => ({vibrationsEnabled: false})},
        "@/context/localMode": {useLocalMode: () => ({activeSource})},
        "@/context/theme": {useTheme: () => ({})},
        "@/context/auth": {useAuth: () => ({loggedIn: false})},
        "react-i18next": {useTranslation: () => ({t: key => key})},
        "@react-native-async-storage/async-storage": {__esModule: true, default: {
            getItem: async () => seen, setItem: async () => { seen = true; },
        }},
    });
    const render = () => { refIndex = 0; return TabsLayout().props; };
    render();
    await Promise.resolve();
    context.mock.timers.tick(300);
    focused = false;
    render();
    assert.deepEqual(routes, ["/(modals)/onboardingModal"]);
    focused = true;
    render();
    render();
    assert.deepEqual(routes, ["/(modals)/onboardingModal", "/(tabs)/profile"]);
    render().onLayout({nativeEvent: {layout: {width: 0, height: 0}}});
    assert.equal(render().children, false);
    render().onLayout({nativeEvent: {layout: {width: 951, height: 669}}});
    assert.equal(render().children.props.minimizeBehavior, "onScrollDown");
    activeSource = "local";
    assert.equal(render().children.type, NativeTabs);
    assert.deepEqual(actions, [{type: "POP_TO", name: "index", target: "home"}]);
});

test("Returning to the cloud profile stays targeted while the router is still on the index", () => {
    let phase = "guest";
    let returnToCloudProfile = false;
    const routes = [];
    const router = {push: route => routes.push(route), replace: route => routes.push(route)};
    const {default: Index} = load("app/index.tsx", {
        react: {useCallback: callback => callback},
        "react/jsx-runtime": {jsx: (_type, props) => props},
        "react-native": {ActivityIndicator: "activity", View: "view"},
        "expo-router": {useFocusEffect: focus => focus(), useRouter: () => router},
        "@/context/auth": {useAuth: () => ({phase})},
        "@/context/localMode": {useLocalMode: () => ({
            returnToCloudProfile,
            setReturnToCloudProfile: value => { returnToCloudProfile = value; },
        })},
        "@/context/theme": {useTheme: () => ({themeColors: {}})},
    });

    Index();
    assert.deepEqual(routes, ["/(tabs)/home"]);
    routes.length = 0;
    returnToCloudProfile = true;
    phase = "checking";
    Index();
    assert.deepEqual(routes, []);
    phase = "mfa";
    Index();
    assert.deepEqual(routes, ["/(modals)/mfaSignInModal"]);
    phase = "ready";
    Index();
    Index();
    assert.deepEqual(routes.slice(-2), ["/(tabs)/profile", "/(tabs)/profile"]);
    returnToCloudProfile = false;
    Index();
    assert.equal(routes.at(-1), "/(tabs)/home");
});

test("A cold local startup skips cloud authentication", context => {
    const fixture = authFixture();
    for (const method of ["initialize", "onAuthStateChange", "startAutoRefresh"]) {
        fixture.client.supabase.auth[method] = () => assert.fail(`Local startup called ${method}`);
    }
    const render = mountAuth(context, fixture, "local");
    assert.equal(render().phase, "guest");
    assert.equal(render().session, null);
});

test("AAL1 without verified TOTP opens the app and changing accounts clears the previous authorization", async context => {
    const fixture = authFixture({factors: [totp("draft", "unverified")]});
    const render = mountAuth(context, fixture);
    fixture.emit("INITIAL_SESSION");
    await waitForPhase(render, "ready");
    assert.equal(render().loggedIn, true);
    fixture.setFactors([totp("new-account-factor")]);
    fixture.emit("SIGNED_IN", signedSession("aal1", "other-player", "other-session"));
    assert.equal(render().session, null);
    await waitForPhase(render, "mfa");
    assert.equal(render().phase, "mfa");
    await render().cancelSignIn();
    assert.deepEqual(fixture.calls.at(-1), ["signOut", {scope: "local"}]);
    assert.equal(render().phase, "guest");
});

test("Password changes check the current password without a TOTP challenge", async context => {
    const fixture = authFixture({session: signedSession("aal2"), factors: [totp("web")]});
    const render = mountAuth(context, fixture);
    fixture.emit("INITIAL_SESSION");
    await waitForPhase(render, "ready");
    assert.equal((await render().updatePassword("new-password", "")).success, false);
    assert.equal((await render().updatePassword("new-password", "correct", () => true)).success, false);
    assert.deepEqual(fixture.calls, []);
    await assert.rejects(render().updatePassword("new-password", "wrong"), {code: "invalid_credentials"});
    assert.ok(!fixture.calls.some(([name]) => name === "updatePassword"));
    await render().updatePassword("new-password", "correct", () => fixture.calls.some(([name]) => name === "signOutPasswordCheck"));
    assert.ok(!fixture.calls.some(([name]) => name === "updatePassword"));
    assert.equal((await render().updatePassword("new-password", "correct")).success, true);
    assert.deepEqual(fixture.calls.slice(-3), [
        ["passwordCheck", {email: "player@example.test", password: "correct"}],
        ["signOutPasswordCheck", {scope: "local"}],
        ["updatePassword", {password: "new-password", current_password: "correct"}],
    ]);
    assert.ok(!fixture.calls.some(([name]) => name === "challenge" || name === "verify" || name === "signOut"));
});

test("Recovery uses the AAL1 token, refreshes and checks any remaining TOTP factors before opening the profile", async context => {
    const session = signedSession();
    const fixture = authFixture({session, factors: [totp("web"), totp("backup")]});
    const render = mountAuth(context, fixture);
    fixture.emit("INITIAL_SESSION");
    await waitForPhase(render, "mfa");
    context.mock.method(globalThis, "fetch", async (url, options) => {
        assert.equal(url, "https://gamenote.eu/.netlify/functions/mfa-recovery");
        assert.equal(options.method, "POST");
        assert.equal(options.headers.Authorization, `Bearer ${session.access_token}`);
        assert.deepEqual(JSON.parse(options.body), {action: "recover", code: "A".repeat(32)});
        fixture.setFactors([totp("backup")]);
        return Response.json({recovered: true});
    });
    await render().recoverSignIn("A".repeat(32));
    await waitForPhase(render, "mfa");
    for (let attempt = 0; attempt < 50 && render().totpFactors.length !== 1; attempt++) await tick(10);
    assert.equal(fixture.calls[0], "refresh");
    assert.equal(render().phase, "mfa");
    assert.equal(render().openRecoveredProfile, false);
    assert.deepEqual(render().totpFactors.map(factor => factor.id), ["backup"]);
    await render().verifySignIn("backup", "012345");
    await waitForPhase(render, "ready");
    assert.equal(render().phase, "ready");
    assert.equal(render().openRecoveredProfile, true);
});

test("Setup checks an isolated password and service status, verifies on the shared account, retries issue, then clears", async context => {
    const session = signedSession();
    const fixture = authFixture({session, factors: [totp("unrelated-draft", "unverified")]});
    const {mfa, calls} = fixture;
    let statusAvailable = false;
    let issueAvailable = false;
    context.mock.method(globalThis, "fetch", async (_url, options) => {
        const request = JSON.parse(options.body);
        calls.push([request.action, request.factorId]);
        if (request.action === "status") {
            return statusAvailable ? Response.json({hasCodes: false}) : Response.json({error: "unavailable"}, {status: 503});
        }
        if (request.action === "issue") {
            const {data} = await fixture.client.supabase.auth.getSession();
            assert.equal(authSession.sessionClaims(data.session).aal, "aal2");
            assert.equal(options.headers.Authorization, `Bearer ${data.session.access_token}`);
            assert.equal(request.factorId, "mobile");
            return issueAvailable ? Response.json({codes: ["FAKE-CODE"]}) : Response.json({error: "unavailable"}, {status: 503});
        }
        assert.equal(request.factorId, "mobile");
        return Response.json({cleared: true});
    });
    await assert.rejects(mfa.checkCurrentPassword(session, "wrong"), {code: "invalid_credentials"});
    await mfa.checkCurrentPassword(session, "correct");
    assert.deepEqual(calls.at(-1), ["signOutPasswordCheck", {scope: "local"}]);
    await assert.rejects(mfa.enrollTotp(session, () => false), /recoveryUnavailable/);
    assert.equal(calls.some(([name]) => name === "enroll"), false);
    statusAvailable = true;

    const draft = await mfa.enrollTotp(session, () => false);
    await mfa.removeUnverifiedFactor(session, draft.id);
    assert.deepEqual(fixture.user().factors, [totp("unrelated-draft", "unverified")]);

    const enrollment = await mfa.enrollTotp(session, () => false);
    await mfa.verifyTotp(session, enrollment.id, "012345");
    await mfa.removeUnverifiedFactor(session, enrollment.id);
    assert.deepEqual(authSession.verifiedTotp(fixture.user()).map(factor => factor.id), ["mobile"]);
    await assert.rejects(mfa.recoveryCodes(session, {action: "issue", factorId: enrollment.id}), /unavailable/);
    issueAvailable = true;
    assert.deepEqual((await mfa.recoveryCodes(session, {action: "issue", factorId: enrollment.id})).codes, ["FAKE-CODE"]);
    await mfa.removeTotp(session, enrollment.id);
    await mfa.recoveryCodes(session, {action: "clear", factorId: enrollment.id});
    assert.deepEqual(authSession.verifiedTotp(fixture.user()), []);
    assert.deepEqual(calls.slice(-2), [["unenroll", {factorId: "mobile"}], ["clear", "mobile"]]);
});

test("TOTP setup removes only abandoned Gamenote TOTP drafts before retrying", async context => {
    const session = signedSession();
    const abandoned = {...totp("abandoned", "unverified"), friendly_name: "Gamenote"};
    const otherDraft = {...totp("other", "unverified"), friendly_name: "Other"};
    const phone = {...totp("phone", "unverified"), friendly_name: "Gamenote", factor_type: "phone"};
    const fixture = authFixture({session, factors: [abandoned, otherDraft, phone]});
    context.mock.method(globalThis, "fetch", async () => Response.json({hasCodes: false}));
    assert.equal(await fixture.mfa.enrollTotp(session, () => true), null);
    assert.deepEqual(fixture.calls, []);
    await fixture.mfa.enrollTotp(session, () => false);
    assert.deepEqual(fixture.calls[0], ["unenroll", {factorId: "abandoned"}]);
    assert.equal(fixture.calls[1][0], "enroll");
    fixture.setFactors([{...abandoned, status: "verified"}]);
    await assert.rejects(fixture.mfa.enrollTotp(session, () => false), /factor/);
    assert.equal(fixture.calls.length, 2);
});

test("The cloud auth error screen offers retry and cancel, and can open the local library", async () => {
    const element = (type, props) => ({type, props});
    let localModeEnabled = false;
    let switches = 0;
    let signOuts = 0;
    const {default: SignIn} = load("app/(modals)/mfaSignInModal.tsx", {
        react: {useRef: current => ({current}), useState: initial => [initial, () => {}]},
        "react/jsx-runtime": {jsx: element, jsxs: element},
        "react-native": {Keyboard: {dismiss() {}}, StyleSheet: {create: value => value}},
        "react-i18next": {useTranslation: () => ({t: key => key})},
        "@/context/auth": {useAuth: () => ({phase: "error", totpFactors: [], cancelSignIn: () => signOuts++})},
        "@/context/localMode": {useLocalMode: () => ({localModeEnabled, switchSource: async () => { switches++; }})},
        "@/context/theme": {useTheme: () => ({themeColors: {}})},
        "@/components/AccountModal": {ModalButton: "button"},
        "@/components/TotpCodeInput": {},
        "@/hooks/useTotpKeyboardScroll": {useTotpKeyboardScroll: () => ({})},
        "@/services/mfa": {},
    });
    const [, errorActions, ...actions] = SignIn().props.children;
    const cancel = actions.find(child => child?.props?.label === "common.cancel");
    assert.ok(errorActions.props.children.some(child => child.props.label === "mfa.retry"));
    await cancel.props.onPress();
    assert.equal(signOuts, 1);

    localModeEnabled = true;
    const local = SignIn().props.children.find(child => child?.props?.label === "screens.localMode.openLibrary");
    await local.props.onPress();
    assert.equal(switches, 1);
    assert.equal(signOuts, 1);
});

test("Login pairs the AutoFill account with a secure current password", () => {
    const source = readFileSync(join(__dirname, "../app/(tabs)/profile/index.tsx"), "utf8");
    const email = source.match(/<TextInput\s[^>]*textContentType="username"[^>]*\/>/)?.[0];
    const password = source.match(/<PasswordInput\s[^>]*textContentType="password"[^>]*\/>/)?.[0];
    assert.match(email, /value=\{email\}/);
    assert.match(email, /onChangeText=\{setEmail\}/);
    assert.match(password, /value=\{password\}/);
    assert.match(password, /onChangeText=\{setPassword\}/);
});

test("A password starts masked and its visibility can be toggled", () => {
    let masked;
    const element = (type, props) => ({type, props});
    const {default: PasswordInput} = load("components/PasswordInput.tsx", {
        react: {useState: initial => [masked ?? (masked = initial), update => { masked = typeof update === "function" ? update(masked) : update; }]},
        "react/jsx-runtime": {jsx: element, jsxs: element},
        "react-native": {Pressable: "button", StyleSheet: {create: value => value}, TextInput: "input", View: "view"},
        "expo-symbols": {SymbolView: "symbol"},
        "react-i18next": {useTranslation: () => ({t: value => value})},
        "@/context/theme": {useTheme: () => ({themeColors: {accent: "blue"}})},
    });
    const render = () => PasswordInput({value: "fixture", textContentType: "password"}).props.children;
    const [input, toggle] = render();
    assert.equal(input.props.secureTextEntry, true);
    assert.equal(input.props.keyboardType, undefined);
    assert.equal(input.props.textContentType, "password");
    toggle.props.onPress();
    assert.equal(render()[0].props.secureTextEntry, false);
    assert.equal(render()[0].props.value, "fixture");
    toggle.props.onPress();
    assert.equal(render()[0].props.secureTextEntry, true);
});

test("TOTP scrolls only by the overlap with the keyboard", context => {
    const listeners = new Map();
    const animate = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = callback => callback();
    context.after(() => {
        if (animate) globalThis.requestAnimationFrame = animate;
        else delete globalThis.requestAnimationFrame;
    });
    const {useTotpKeyboardScroll} = load("hooks/useTotpKeyboardScroll.ts", {
        react: {
            useCallback: callback => callback,
            useEffect: effect => { context.after(effect()); },
            useRef: current => ({current}),
            useState: initial => [initial, () => {}],
        },
        "react-native": {Keyboard: {
            addListener(name, callback) {
                listeners.set(name, callback);
                return {remove: () => listeners.delete(name)};
            },
        }},
    });
    const {scrollProps, fieldProps} = useTotpKeyboardScroll(true);
    const scrolls = [];
    let fieldTop = 490;
    scrollProps.ref.current = {
        getNativeScrollRef: () => ({measureInWindow: callback => callback(0, 60, 380, 700)}),
        scrollTo: options => scrolls.push(options),
    };
    fieldProps.fieldRef.current = {measureInWindow: callback => callback(0, fieldTop, 320, 50)};
    scrollProps.onScroll({nativeEvent: {contentOffset: {y: 24}}});
    const showKeyboard = () => listeners.get("keyboardDidShow")({endCoordinates: {screenY: 560}});

    fieldProps.onFocusChange(true);
    showKeyboard();
    assert.deepEqual(scrolls, []);
    fieldTop = 520;
    showKeyboard();
    assert.deepEqual(scrolls, [{y: 42, animated: true}]);
    fieldProps.onFocusChange(false);
    showKeyboard();
    assert.equal(scrolls.length, 1);
});

test("TOTP input preserves leading zeros and strips pasted whitespace, and Platinum needs active TOTP", () => {
    const {normalizeTotpCode, totpQrMarkup} = load("utils/totpCode.ts");
    assert.equal(normalizeTotpCode(" 01 23\n45 "), "012345");
    assert.equal(normalizeTotpCode("012345"), "012345");
    assert.equal(normalizeTotpCode("01234567"), "012345");
    const input = readFileSync(join(__dirname, "../components/TotpCodeInput.tsx"), "utf8");
    assert.equal(input.match(/<TextInput\b/g)?.length, 1);
    assert.match(input, /textContentType="oneTimeCode"/);
    assert.match(input, /keyboardType="number-pad"/);
    assert.match(input, /contextMenuHidden=\{false}/);
    assert.match(input, /ClipboardPasteButton/);
    assert.doesNotMatch(input, /caretHidden/);
    assert.equal(totpQrMarkup('data:image/svg+xml;utf-8,<svg width="192" height="192"></svg>'),
        '<svg viewBox="0 0 192 192" width="192" height="192"></svg>');
    const scaledSvg = '<svg viewBox="1 1 25 25" width="192" height="192"></svg>';
    assert.equal(totpQrMarkup(scaledSvg), scaledSvg);

    const {hasPlatinum} = load("utils/profileAchievements.ts");
    const stats = {totalGames: 50, finishedGames: 25, totalPlaytime: 3000, bestGames: 10};
    assert.equal(hasPlatinum(stats, false), false);
    assert.equal(hasPlatinum(stats, true), true);
    for (const key of Object.keys(stats)) {
        assert.equal(hasPlatinum({...stats, [key]: stats[key] - 1}, true), false);
    }
});

test("Sharing covers private, first public username, scope changes, revocation and conflicts", async () => {
    let row = null;
    let saveError = null;
    const rpcCalls = [];
    const request = {
        select(columns) { assert.equal(columns, "username,share_scope"); return this; },
        eq(column, value) { assert.deepEqual([column, value], ["user_id", "player"]); return this; },
        maybeSingle: async () => noError(row),
    };
    const supabase = {
        from: name => { assert.equal(name, "library_shares"); return request; },
        rpc: async (name, params) => {
            rpcCalls.push([name, params]);
            if (name === "check_library_username") return noError({available: params.p_username !== "taken"});
            assert.equal(name, "save_library_share");
            if (saveError) return {data: null, error: {code: saveError}};
            row = {...row, username: row?.username ?? params.p_username, share_scope: params.p_scope};
            return noError(row);
        },
    };
    const session = signedSession();
    const {loadShareSettings, saveShareSettings, publicProfileUrl} = load("services/libraryShare.ts", {
        "./supabase": {supabase, requireSession: expected => assert.equal(expected, session)},
    });
    const initial = await loadShareSettings("player");
    assert.deepEqual(initial, {username: null, share_scope: "none"});
    assert.equal(publicProfileUrl(initial, "none"), "");
    await assert.rejects(saveShareSettings(session, initial, " stats ", "library"), /reserved/);
    await assert.rejects(saveShareSettings(session, initial, "a!", "library"), /invalid/);
    await assert.rejects(saveShareSettings(session, initial, "TAKEN", "library"), /taken/);
    saveError = "23505";
    await assert.rejects(saveShareSettings(session, initial, "raced", "library"), /taken/);
    saveError = "offline";
    await assert.rejects(saveShareSettings(session, initial, "player-name", "library"), /saveError/);
    saveError = null;
    const shared = await saveShareSettings(session, initial, " Player-Name ", "library");
    assert.deepEqual(rpcCalls.slice(-2), [
        ["check_library_username", {p_username: "player-name"}],
        ["save_library_share", {p_username: "player-name", p_scope: "library"}],
    ]);
    assert.equal(publicProfileUrl(shared, "library"), "https://gamenote.eu/player-name");
    assert.equal(publicProfileUrl(shared, "all"), "");
    const expanded = await saveShareSettings(session, shared, "ignored", "all");
    assert.deepEqual(rpcCalls.at(-1), ["save_library_share", {p_username: null, p_scope: "all"}]);
    assert.equal(publicProfileUrl(expanded, "all"), "https://gamenote.eu/player-name");
    const revoked = await saveShareSettings(session, expanded, "ignored", "none");
    assert.deepEqual(rpcCalls.at(-1), ["save_library_share", {p_username: null, p_scope: "none"}]);
    assert.equal(publicProfileUrl(revoked, "none"), "");
});

test("Group links preserve the public web route and require an active sharing scope", () => {
    const {publicGroupUrl} = load("services/libraryShare.ts", {
        "./supabase": {supabase: {}, requireSession: async () => {}},
    });
    const groupId = "95d7ffe5-ae1c-4c48-a715-1a71c1bd3fde";
    for (const share_scope of ["library", "all"]) {
        assert.equal(publicGroupUrl({username: "player-a", share_scope}, groupId),
            `https://gamenote.eu/player-a?tab=groups&group=${groupId}`);
    }
    assert.equal(publicGroupUrl({username: "player-a", share_scope: "none"}, groupId), "");
    assert.equal(publicGroupUrl(null, groupId), "");
    assert.equal(publicGroupUrl({username: "player-a", share_scope: "library"}, ""), "");
    assert.equal(publicGroupUrl({username: "bad/name", share_scope: "library"}, groupId), "");
    assert.equal(publicGroupUrl({username: "player-a", share_scope: "library"}, "group /?"),
        "https://gamenote.eu/player-a?tab=groups&group=group%20%2F%3F");
});

test("Both languages explain the public profile card, detailed statistics and how to revoke access", () => {
    const hr = require("../translations/hr.json").libraryShare;
    const en = require("../translations/en.json").libraryShare;
    assert.match(hr.scopeHint, /profilnu sliku i osnovnu statistiku/);
    assert.match(en.scopeHint, /profile picture and basic play stats/);
    for (const labels of [hr, en]) assert.ok(labels.scopeHint.includes(labels.none));
    assert.equal(hr.statsCategory, "Detaljna statistika");
    assert.equal(en.statsCategory, "Detailed stats");
});

test("Group sharing and picker controls have approved HR and EN copy", () => {
    const hr = require("../translations/hr.json");
    const en = require("../translations/en.json");
    assert.equal(hr.groups.shareA11y, "Podijeli grupu");
    assert.equal(en.groups.shareA11y, "Share group");
    assert.equal(hr.groups.searchGames, "Pretraži po naslovu ili platformi");
    assert.equal(en.groups.searchGames, "Search by title or platform");
    assert.equal(hr.groups.filterStatusA11y, "Filtriraj igre po statusu");
    assert.equal(en.groups.filterStatusA11y, "Filter games by status");
    assert.equal(hr.groups.filterPlatformA11y, "Filtriraj igre po platformi");
    assert.equal(en.groups.filterPlatformA11y, "Filter games by platform");
    assert.equal(hr.groups.allStatuses, "Svi statusi");
    assert.equal(en.groups.allStatuses, "All statuses");
    assert.equal(hr.groups.selectFiltered, "Odaberi sve filtrirane igre");
    assert.equal(en.groups.selectFiltered, "Select all filtered games");
    assert.equal(hr.groups.clearFiltered, "Ukloni odabir filtriranih igara");
    assert.equal(en.groups.clearFiltered, "Clear filtered selection");
    assert.equal(hr.groups.selectedCount_one, "{{count}} odabrana igra");
    assert.equal(hr.groups.selectedCount_few, "{{count}} odabrane igre");
    assert.equal(hr.groups.selectedCount_other, "{{count}} odabranih igara");
    assert.equal(en.groups.selectedCount_one, "{{count}} selected game");
    assert.equal(en.groups.selectedCount_other, "{{count}} selected games");
    assert.ok(hr.groups.shareDisabled.includes(hr.libraryShare.title));
    assert.ok(hr.groups.shareDisabled.includes(hr.libraryShare.library));
    assert.ok(hr.groups.shareDisabled.includes(hr.libraryShare.all));
    assert.ok(en.groups.shareDisabled.includes(en.libraryShare.title));
    assert.ok(en.groups.shareDisabled.includes(en.libraryShare.library));
    assert.ok(en.groups.shareDisabled.includes(en.libraryShare.all));
});

test("A public link requires a valid profile and the server must confirm the requested scope", async () => {
    let response;
    const request = {
        select() { return this; },
        eq() { return this; },
        maybeSingle: async () => noError(response),
    };
    const supabase = {from: () => request, rpc: async () => noError(response)};
    const {loadShareSettings, saveShareSettings, publicProfileUrl} = load("services/libraryShare.ts", {
        "./supabase": {supabase, requireSession: async () => {}},
    });
    const saved = {username: "player", share_scope: "library"};
    const session = signedSession();
    for (const invalid of [{}, {username: "player", share_scope: "unknown"},
        {username: "player/other", share_scope: "all"}, {username: null, share_scope: "all"}]) {
        response = invalid;
        await assert.rejects(loadShareSettings("player"), /loadError/);
        assert.equal(publicProfileUrl(invalid, invalid.share_scope), "");
        await assert.rejects(saveShareSettings(session, saved, "", "all"), /saveError/);
    }
    response = saved;
    await assert.rejects(saveShareSettings(session, saved, "", "none"), /saveError/);
    response = {username: "other", share_scope: "all"};
    await assert.rejects(saveShareSettings(session, saved, "", "all"), /saveError/);
    response = {username: null, share_scope: "none"};
    assert.deepEqual(await saveShareSettings(session, saved, "", "none"), response);
});

function mountAccountModal(failPreferences = false) {
    const account = {user: {id: "player", email: "private+test@example.test"}, username: "Player", totpFactors: []};
    const alerts = [];
    const elements = [];
    const states = [];
    const calls = [];
    let locked = false;
    const guard = {
        begin() {
            if (locked) return false;
            locked = true;
            return true;
        },
        unlock() { locked = false; },
        get saving() { return locked; },
    };
    let index = 0;
    const images = [];
    const symbols = [];
    function element(type, props) {
        elements.push({type, props});
        if (type === "image") images.push(props);
        if (type === "symbol") symbols.push(props.name);
        return {type, props};
    }
    const {default: Modal} = load("app/(modals)/manageAccountModal.tsx", {
        "@/hooks/usePhotoPicker": {usePhotoPicker: () => async () => [{uri: "file:///avatar.jpg"}]},
        react: {
            useState(initial) {
                const slot = index++;
                return [states[slot] ?? initial, value => { states[slot] = value; }];
            },
            useRef: current => ({current}), useEffect() {},
        },
        "react/jsx-runtime": {jsx: element, jsxs: element},
        "react-native": {Pressable: "press", Keyboard: {dismiss() {}},
            Alert: {alert: (...args) => alerts.push(args)}, StyleSheet: {create: styles => styles}},
        "expo-router": {Stack: {}, useRouter: () => ({})},
        "expo-image": {Image: "image"},
        "expo-symbols": {SymbolView: "symbol"},
        "react-i18next": {useTranslation: () => ({t: key => key})},
        "@/hooks/useFormSave": {useFormSave: () => guard},
        "@/hooks/useLibraryPreference": {clearLibraryPreferences: async id => {
            calls.push(["preferences", id]);
            if (failPreferences) {
                failPreferences = false;
                throw new Error("storage");
            }
        }},
        "@/context/localMode": {useLocalMode: () => ({
            pauseMirrorForDeletion(id) {
                calls.push(["pause", id]);
                return () => calls.push(["resume", id]);
            },
        })},
        "@/services/recap/notice": {clearCloudRecap: async id => calls.push(["recap", id])},
        "@/context/auth": {useAuth: () => account},
        "@/context/theme": {useTheme: () => ({themeColors: {}})},
        "@/constants/layout": {screenContent: {}},
        "@/constants/theme": {},
        "@/components/PasswordInput": {},
        "@/components/AccountModal": {ModalInput: "input", ModalButton: "button"},
    });
    function render(avatarUrl) {
        index = 0;
        elements.length = 0;
        images.length = 0;
        symbols.length = 0;
        account.avatarUrl = avatarUrl;
        Modal();
        return images.map(image => image.source.uri);
    }
    function form() {
        render();
        return {
            open: elements.find(item => item.type === "press" && item.props.children?.[0]?.props?.name === "trash.fill")?.props,
            input: elements.find(item => item.type === "input")?.props,
            confirm: elements.find(item => item.type === "button" && item.props.destructive)?.props,
            cancel: elements.find(item => item.type === "button" && item.props.secondary)?.props,
        };
    }
    return {account, alerts, calls, form, render, images, symbols, elements};
}

test("Deletion requires DELETE, resets on cancel and retries only failed cleanup", async () => {
    const {account, alerts, calls, form} = mountAccountModal(true);
    let requests = 0;
    account.deleteAccount = async () => {
        requests++;
        return {outcome: "deleted"};
    };
    form().open.onPress();
    for (const wrong of ["", "delete", "DELETE "]) {
        form().input.onChangeText(wrong);
        assert.equal(form().confirm.disabled, true);
        await form().confirm.onPress();
    }
    assert.equal(requests, 0);
    form().input.onChangeText("DELETE");
    form().cancel.onPress();
    form().open.onPress();
    assert.equal(form().input.value, "");
    form().input.onChangeText("DELETE");
    const confirm = form().confirm;
    assert.equal(confirm.disabled, false);
    await Promise.all([confirm.onPress(), confirm.onPress()]);
    assert.equal(requests, 1);
    assert.deepEqual(calls, [["pause", "player"], ["preferences", "player"], ["recap", "player"]]);
    assert.equal(alerts[0][0], "profile.manageAccountDeleteSuccess");
    assert.equal(alerts[0][1], "profile.deleteCleanup");
    await alerts[0][2][1].onPress();
    assert.equal(requests, 1);
    assert.deepEqual(calls.slice(3), [["preferences", "player"]]);
    assert.deepEqual(alerts[1], ["profile.manageAccountDeleteSuccess"]);
});

test("Account errors release the form, protect local data and never display raw errors", async () => {
    for (const [outcome, message] of [["failed", "profile.deleteFailed"], ["expired", "ui.session"],
        ["unknown", "profile.deleteUnknown"], ["throw", "profile.deleteUnknown"]]) {
        const {account, alerts, calls, form} = mountAccountModal();
        account.deleteAccount = async () => {
            if (outcome === "throw") throw new Error("sensitive server message");
            return {outcome};
        };
        form().open.onPress();
        form().input.onChangeText("DELETE");
        await form().confirm.onPress();
        assert.equal(form().confirm.busy, false);
        assert.equal(form().input.value, "");
        assert.deepEqual(alerts, [[message]]);
        assert.equal(calls.some(([name]) => name === "preferences" || name === "recap"), false);
        if (outcome === "failed") assert.deepEqual(calls.at(-1), ["resume", "player"]);
    }
});

test("The account deletion notice explains local copies in both languages", () => {
    for (const {profile} of [require("../translations/hr.json"), require("../translations/en.json")]) {
        assert.match(profile.manageAccountDeleteConfirmMsg, /DELETE/);
        assert.match(profile.manageAccountDeleteConfirmMsg, /zrcaljene kopije|mirrored copies/);
        assert.ok(profile.deleteFailed && profile.deleteUnknown && profile.deleteCleanup);
    }
});

test("Account avatar never builds an image request from the email and falls back locally on failure", () => {
    const {render, images, symbols} = mountAccountModal();
    for (const empty of [undefined, null, "", "   "]) {
        assert.deepEqual(render(empty), []);
        assert.ok(symbols.includes("person.fill"));
    }
    const custom = "https://images.example.test/custom.jpg";
    assert.deepEqual(render(custom), [custom]);
    images[0].onError();
    assert.deepEqual(render(custom), []);
    assert.ok(symbols.includes("person.fill"));
    assert.deepEqual(render(custom + "?v=2"), [custom + "?v=2"]);
});

test("Picking an avatar only previews it and cancel restores the profile image", async () => {
    const {render, account, elements} = mountAccountModal();
    const url = "https://images.example.test/original.jpg";
    account.updateAvatar = () => assert.fail("Upload before save");
    render(url);
    await elements.find(item => item.props.children?.[1]?.props?.children === "screens.localMode.chooseAvatar").props.onPress();
    assert.deepEqual(render(url), ["file:///avatar.jpg"]);
    elements.find(item => item.type === "press" && item.props.children?.props?.children === "common.cancel").props.onPress();
    assert.deepEqual(render(url), [url]);
});

test("Avatar upload uses the signed session and never updates a different account", async context => {
    const session = signedSession();
    const {client, emit} = authFixture({session});
    const {updateAvatar} = load("services/supabaseAuth.ts", {"./supabase": client, "./authSession": authSession});
    const updates = [];
    client.supabase.auth.updateUser = async attributes => {
        updates.push(attributes.data.avatar_url);
        return noError({});
    };
    const file = {size: 3, base64: async () => "YWJj"};
    const url = "https://images.example.test/photo.jpg";
    const upload = context.mock.method(globalThis, "fetch", async (endpoint, request) => {
        assert.equal(endpoint, "https://gamenote.eu/.netlify/functions/app-api");
        assert.equal(request.headers.Authorization, "Bearer " + session.access_token);
        assert.deepEqual(JSON.parse(request.body), {action: "avatar", image: "YWJj"});
        return Response.json({url});
    });
    await assert.rejects(updateAvatar({...file, size: 4000000}, session), /avatarSize/);
    await updateAvatar("  " + url + "  ", session);
    assert.equal(upload.mock.callCount(), 0);
    assert.equal((await updateAvatar(file, session)).success, true);
    upload.mock.mockImplementation(async () => {
        emit("SIGNED_OUT", null);
        return Response.json({url});
    });
    await assert.rejects(updateAvatar(file, session), /session/);
    assert.deepEqual(updates, [url, url]);
});

function settingsPage(context, language = "hr", profile = "guest") {
    const strings = language === "hr" ? require("../translations/hr.json") : require("../translations/en.json");
    const t = key => key.split(".").reduce((value, part) => value[part], strings);
    const alerts = [];
    const cleanups = [];
    const unmount = () => cleanups.splice(0).forEach(cleanup => cleanup());
    context.after(unmount);
    const elements = [];
    const element = (type, props) => {
        elements.push(props);
        return {type, props};
    };
    const mail = {openURL: context.mock.fn(async () => true)};
    const clipboard = {setStringAsync: context.mock.fn(async () => true)};
    const push = context.mock.fn();
    const imports = {
        react: {
            useState: initial => [initial, () => {}],
            useRef: current => ({current}),
            useEffect(effect) {
                const cleanup = effect();
                if (cleanup) cleanups.push(cleanup);
            },
        },
        "react/jsx-runtime": {jsx: element, jsxs: element},
        "react-native": {
            StyleSheet: {create: value => value}, Linking: mail,
            Alert: {alert: (...args) => alerts.push(args)}, AccessibilityInfo: {announceForAccessibility() {}},
        },
        "expo-clipboard": clipboard, "expo-haptics": {}, "expo-symbols": {},
        "expo-router": {useRouter: () => ({push})},
        "react-i18next": {useTranslation: () => ({t})},
        "@/context/settings": {useSettings: () => ({
            language, localModeEnabled: profile === "local", activeSource: profile === "local" ? "local" : "cloud",
        })},
        "@/context/auth": {useAuth: () => ({loggedIn: profile === "cloud"})},
        "@/context/theme": {useTheme: () => ({themeColors: {}})},
        "@/services/localPhotos": {}, "@/components/ScreenViewport": {}, "@/constants/layout": {screenContent: {}},
        "@/components/AccentColorPicker": {}, "@/components/SelectMenu": {},
    };
    const {default: Settings} = load("app/settings.tsx", {
        ...imports,
        "@/hooks/useCopy": load("hooks/useCopy.ts", imports),
    });
    Settings();
    function press(key) {
        const button = elements.find(props => props.accessibilityLabel === t(key));
        assert.ok(button && !button.disabled, key);
        return button.onPress();
    }
    return {strings, alerts, elements, mail, clipboard, push, press};
}

for (const [language, title, profile] of [["hr", "Privatnost i kontakt", "guest"], ["en", "Privacy & Contact", "local"]]) {
    test(`Privacy and developer contact are available in ${language} for ${profile}`, async context => {
        const page = settingsPage(context, language, profile);
        assert.ok(page.elements.some(props => props.accessibilityRole === "header" && props.children === title));
        await page.press("register.privacyLink");
        assert.deepEqual(page.push.mock.calls[0].arguments, ["/settings/privacy"]);
        for (const document of [require("../constants/privacy.json"), require("../constants/terms.json")]) {
            assert.ok(document[language].some(line => line.includes("contact@barisa.me")));
            assert.ok(document[language].filter(line => line.startsWith("## ")).length >= 12);
        }
        const privacy = require("../constants/privacy.json")[language].join(" ");
        for (const service of ["SQLite", "Keychain", "Twitch", "IGDB", "ImgBB"]) assert.ok(privacy.includes(service));
        assert.match(privacy, language === "hr" ? /nisu šifrirane/ : /unencrypted/);
        assert.ok(require("../constants/terms.json")[language].some(line => line.includes("ImgBB")));
        await page.press("settings.privacySupport.contact");
        assert.deepEqual(page.mail.openURL.mock.calls[0].arguments, ["mailto:contact@barisa.me"]);
        assert.equal(page.clipboard.setStringAsync.mock.callCount(), 0);
        await page.press("settings.privacySupport.copyEmail");
        assert.deepEqual(page.clipboard.setStringAsync.mock.calls[0].arguments, ["contact@barisa.me"]);
        assert.deepEqual(page.alerts, []);
    });
}

test("Mail failure offers explicit copying and handles an unavailable clipboard", async context => {
    const page = settingsPage(context, "en", "local");
    page.mail.openURL.mock.mockImplementation(async () => { throw new Error("no mail"); });
    await page.press("settings.privacySupport.contact");
    const [title, address, actions] = page.alerts[0];
    assert.equal(title, "Contact the developer");
    assert.equal(address, "contact@barisa.me");
    assert.equal(page.clipboard.setStringAsync.mock.callCount(), 0);
    page.clipboard.setStringAsync.mock.mockImplementation(async () => false);
    await actions.find(action => action.text === "Copy email address").onPress();
    assert.deepEqual(page.clipboard.setStringAsync.mock.calls[0].arguments, [address]);
    assert.deepEqual(page.alerts[1], [page.strings.mfa.copyError]);
});

function deletionRequest(fixture, respond) {
    const calls = [];
    fixture.client.supabase.rpc = name => {
        const call = {name};
        calls.push(call);
        return {
            setHeader(key, value) { call.header = [key, value]; return this; },
            retry(enabled) { call.retry = enabled; return this; },
            abortSignal(signal) { return respond(signal); },
        };
    };
    return calls;
}

test("A confirmed deletion uses the current TOTP session, signs out locally and blocks stale auth events", async context => {
    const session = signedSession("aal2");
    const fixture = authFixture({session, factors: [totp("active")]});
    const calls = deletionRequest(fixture, async () => ({status: 204, ...noError(null)}));
    const render = mountAuth(context, fixture);
    fixture.emit("INITIAL_SESSION");
    await waitForPhase(render, "ready");
    const {deleteAccount} = render();
    const [first, second] = await Promise.all([deleteAccount(), deleteAccount()]);
    assert.equal(first.outcome, "deleted");
    assert.equal(second.outcome, "failed");
    assert.deepEqual(calls, [{name: "delete_user_account", header: ["Authorization", "Bearer " + session.access_token], retry: false}]);
    assert.deepEqual(fixture.calls, [["signOut", {scope: "local"}]]);
    assert.equal(render().phase, "guest");
    assert.equal(render().knownCloudUserId, null);
    fixture.emit("TOKEN_REFRESHED", session);
    assert.equal(render().session, null);
    assert.equal(render().phase, "guest");
    assert.equal((await deleteAccount()).outcome, "failed");
    assert.equal(calls.length, 1);
});

test("An expired or uncertain deletion requires fresh authentication and never retries the RPC", async context => {
    for (const [outcome, respond] of [
        ["expired", () => ({status: 401, error: {code: "PGRST301"}})],
        ["unknown", () => { throw new Error("offline"); }],
        ["unknown", () => ({status: 0, error: {message: "connection lost"}})],
        ["unknown", () => ({status: 200, ...noError({})})],
        ["unknown", () => ({status: 502, error: {message: "upstream"}})],
    ]) {
        const fixture = authFixture();
        const calls = deletionRequest(fixture, respond);
        const render = mountAuth(context, fixture);
        fixture.emit("INITIAL_SESSION");
        await waitForPhase(render, "ready");
        assert.equal((await render().deleteAccount()).outcome, outcome);
        assert.equal(render().phase, "guest");
        fixture.setFactors([totp("current")]);
        fixture.emit("SIGNED_IN", signedSession("aal1", "player", "new-session"));
        await waitForPhase(render, "mfa");
        assert.equal(render().loggedIn, false);
        assert.equal(calls.length, 1);
    }
});

test("A rejected deletion keeps the account open and a stale confirmation cannot delete another user", async context => {
    const fixture = authFixture();
    let response = {status: 200, ...noError(false)};
    const calls = deletionRequest(fixture, () => response);
    const render = mountAuth(context, fixture);
    fixture.emit("INITIAL_SESSION");
    await waitForPhase(render, "ready");
    const {deleteAccount} = render();
    assert.equal((await deleteAccount()).outcome, "failed");
    response = {status: 403, error: {message: "denied"}};
    assert.equal((await deleteAccount()).outcome, "failed");
    assert.equal(render().loggedIn, true);
    fixture.emit("SIGNED_IN", signedSession("aal1", "other", "other-session"));
    await waitForPhase(render, "ready");
    assert.equal((await deleteAccount()).outcome, "failed");
    assert.equal(calls.length, 2);
    assert.deepEqual(fixture.calls, []);
    assert.equal(render().user.id, "other");
});

test("Cleanup cannot sign out an account that changed while the deletion was in flight", async context => {
    const fixture = authFixture();
    const render = mountAuth(context, fixture);
    fixture.emit("INITIAL_SESSION");
    await waitForPhase(render, "ready");
    deletionRequest(fixture, () => {
        fixture.emit("SIGNED_IN", signedSession("aal1", "other", "other-session"));
        return {status: 200, ...noError(true)};
    });
    assert.equal((await render().deleteAccount()).outcome, "deleted");
    await waitForPhase(render, "ready");
    assert.equal(render().user.id, "other");
    assert.deepEqual(fixture.calls, []);
});

test("Failed device sign-out leaves no authorized view and retries only session cleanup", async context => {
    const fixture = authFixture();
    const calls = deletionRequest(fixture, () => ({status: 200, ...noError({success: true})}));
    const auth = fixture.client.supabase.auth;
    const signOut = auth.signOut;
    auth.signOut = async () => ({error: new Error("storage")});
    const render = mountAuth(context, fixture);
    fixture.emit("INITIAL_SESSION");
    await waitForPhase(render, "ready");
    const result = await render().deleteAccount();
    assert.equal(result.outcome, "deleted");
    assert.equal(render().phase, "guest");
    fixture.emit("TOKEN_REFRESHED");
    assert.equal(render().loggedIn, false);
    await assert.rejects(result.retrySignOut(), /storage/);
    auth.signOut = signOut;
    await result.retrySignOut();
    assert.equal((await auth.getSession()).data.session, null);
    assert.equal(calls.length, 1);
});

test("A deletion timeout aborts the request without making another attempt", async context => {
    context.mock.timers.enable({apis: ["setTimeout"]});
    const fixture = authFixture();
    const calls = deletionRequest(fixture, signal => new Promise((_, reject) => {
        signal.addEventListener("abort", () => reject(new Error("timeout")));
    }));
    const auth = load("services/supabaseAuth.ts", {"./supabase": fixture.client, "./authSession": authSession});
    const result = auth.deleteAccount(signedSession());
    await Promise.resolve();
    context.mock.timers.tick(15000);
    assert.equal(await result, "unknown");
    assert.equal(calls.length, 1);
});

test("The installed Supabase client sends one authenticated deletion POST and accepts a void response", async () => {
    const {createClient} = require("@supabase/supabase-js");
    const session = signedSession();
    const requests = [];
    const supabase = createClient("https://example.invalid", "mock-key", {
        auth: {persistSession: false, autoRefreshToken: false, detectSessionInUrl: false},
        global: {fetch: async (url, init) => {
            requests.push([url, init.method, new Headers(init.headers).get("authorization")]);
            return new Response(null, {status: 204});
        }},
    });
    const auth = load("services/supabaseAuth.ts", {
        "./supabase": {supabase, requireSession: async () => session},
        "./authSession": authSession,
    });
    assert.equal(await auth.deleteAccount(session), "deleted");
    assert.deepEqual(requests, [["https://example.invalid/rest/v1/rpc/delete_user_account", "POST", "Bearer " + session.access_token]]);
});

test("Odjava potvrđuje uklanjanje sesije samo na ovom uređaju", async () => {
    const {client, calls} = authFixture();
    const api = load("services/supabaseAuth.ts", {"./supabase": client, "./authSession": authSession});
    const auth = client.supabase.auth;
    const logout = auth.signOut;
    auth.signOut = async () => ({error: {code: "network"}});
    assert.equal((await api.signOut()).success, false);
    auth.signOut = async () => noError({});
    assert.equal((await api.signOut()).success, false);
    auth.signOut = logout;
    assert.equal((await api.signOut()).success, true);
    assert.deepEqual(calls, [["signOut", {scope: "local"}]]);
});

test("Registracija prijavljuje gosta izravno kroz Supabase sesiju", async context => {
    const fixture = authFixture();
    const render = mountAuth(context, fixture);
    fixture.emit("INITIAL_SESSION", null);
    await waitForPhase(render, "guest");
    const session = signedSession();
    fixture.client.supabase.auth.signUp = async params => {
        assert.deepEqual(params, {email: session.user.email, password: "Password1", options: {data: {name: "Player"}}});
        fixture.emit("SIGNED_IN", session);
        return noError({session, user: session.user});
    };
    assert.deepEqual(await render().signUp(session.user.email, "Password1", "Player"), {success: true});
    await waitForPhase(render, "ready");
    assert.equal(render().loggedIn, true);
    assert.deepEqual(render().session, session);
});

test("Registracija bez sesije i zauzeta adresa ne prikazuju uspjeh", async () => {
    const auth = {};
    const api = load("services/supabaseAuth.ts", {"./supabase": {supabase: {auth}}, "./authSession": authSession});
    const submit = () => api.signUp("demo@example.test", "abc", "demo");
    auth.signUp = async () => noError({session: null});
    const failure = {success: false, error: "accountErrors.registration"};
    assert.deepEqual(await submit(), failure);
    for (const code of ["user_already_exists", "email_exists"]) {
        auth.signUp = async () => ({error: {code}});
        assert.deepEqual(await submit(), failure);
    }
    auth.signUp = async () => ({error: {code: "over_request_rate_limit"}});
    assert.equal((await submit()).error, "accountErrors.rateLimit");
    auth.signUp = async () => ({error: {code: "weak_password"}});
    assert.equal((await submit()).error, "register.passwordLength");
    auth.signInWithPassword = async () => ({error: {code: "invalid_credentials"}});
    assert.equal((await api.signIn("a", "b")).error, "accountErrors.credentials");
});

test("Velika MFA sesija preživljava migraciju, prekid zapisa i restart", async () => {
    const key = "sb-demo-auth-token";
    const original = JSON.stringify({user: {name: "Šime🎮".repeat(900)}, factors: [totp("phone")]});
    const storage = new Map([[key, original]]);
    const secure = new Map();
    let failDelete = false;
    let reads = 0;
    let failAfterCommit = false;
    let fail = true;
    /** @returns {typeof import("../services/sessionStorage").sessionStorage} */
    const open = () => load("services/sessionStorage.ts", {
        "@react-native-async-storage/async-storage": {__esModule: true, default: {
            getItem: async name => storage.get(name) ?? null,
            setItem: async (name, value) => {
                storage.set(name, value);
                if (name === key && failAfterCommit) throw Error("interrupted");
            },
            removeItem: async name => storage.delete(name),
        }},
        "expo-secure-store": {
            getItemAsync: async name => { reads++; return secure.get(name) ?? null; },
            setItemAsync: async (name, value) => {
                if (fail && name.endsWith(".2")) throw Error("keychain");
                assert.ok(Buffer.byteLength(value) < 2048);
                secure.set(name, value);
            },
            deleteItemAsync: async name => {
                if (failDelete) throw Error("keychain delete");
                secure.delete(name);
            },
        },
    }).sessionStorage;
    await assert.rejects(open().getItem(key), /keychain/);
    assert.equal(storage.get(key), original);
    assert.equal(secure.size, 0);
    fail = false;
    assert.equal(await open().getItem(key), original);
    const concurrent = open();
    const before = reads;
    const values = await Promise.all([concurrent.getItem(key), concurrent.getItem(key), concurrent.getItem(key)]);
    assert.deepEqual(values, [original, original, original]);
    assert.equal(reads - before, secure.size);
    const pending = concurrent.getItem(key);
    const writing = concurrent.setItem(key, "after");
    const updated = concurrent.getItem(key);
    const removing = concurrent.removeItem(key);
    const removed = concurrent.getItem(key);
    assert.deepEqual(await Promise.all([pending, writing, updated, removing, removed]),
        [original, undefined, "after", undefined, null]);
    await concurrent.setItem(key, original);
    assert.match(storage.get(key), /^keychain\.v1\./);
    fail = true;
    await assert.rejects(open().setItem(key, "x".repeat(3000)), /keychain/);
    assert.equal(await open().getItem(key), original);
    fail = false;
    failDelete = true;
    await open().setItem(key, "committed");
    assert.equal(await open().getItem(key), "committed");
    assert.ok(secure.size > 1);
    failDelete = false;
    assert.equal(await open().getItem(key), "committed");
    assert.equal(secure.size, 1);
    const session = open();
    await Promise.all([session.setItem(key, "new"), session.setItem(key, "latest")]);
    assert.equal(await open().getItem(key), "latest");
    failAfterCommit = true;
    await assert.rejects(session.setItem(key, "switched"), /interrupted/);
    failAfterCommit = false;
    assert.equal(await open().getItem(key), "switched");
    assert.equal(secure.size, 1);
    failDelete = true;
    await session.setItem(key, original);
    failDelete = false;
    await open().removeItem(key);
    assert.equal(await open().getItem(key), null);
    assert.equal(secure.size, 0);

    fail = true;
    for (const previous of [null, original, "saved"]) {
        failDelete = true;
        if (previous === original) storage.set(key, original);
        if (previous === "saved") await open().setItem(key, previous);
        const write = previous === original ? open().getItem(key) : open().setItem(key, original);
        await assert.rejects(write, /keychain/);
        assert.ok(secure.size >= 2);
        await assert.rejects(open().removeItem(key), /keychain delete/);
        if (previous === "saved") assert.equal(await open().getItem(key), previous);
        failDelete = false;
        await open().removeItem(key);
        assert.equal(secure.size, 0);
        assert.equal(storage.size, 0);
    }
});

test("TOTP odbija vanjske resurse i CSS iz QR ulaza", () => {
    const {totpQrMarkup} = load("utils/totpCode.ts");
    assert.equal(totpQrMarkup('<svg><image href="https://example.test/"/></svg>'), "");
    assert.equal(totpQrMarkup("<svg><style>rect{fill:red}</style></svg>"), "");
    assert.match(totpQrMarkup('<svg><path d="M1 1"/></svg>'), /path/);
});

test("Brisanje tijekom prvog dohvata grupa ne vraća uklonjene retke", async () => {
    let state;
    let known;
    const pending = Promise.withResolvers();
    const {GroupsProvider} = load("context/GroupsContext.tsx", {
        react: {
            createContext: () => ({Provider: "groups"}),
            useRef: current => ({current}),
            useMemo: callback => callback(),
            useCallback: callback => callback,
            useState: initial => {
                state = initial();
                return [state, update => { state = update(state); }];
            },
            useEffect: effect => effect(),
        },
        "react/jsx-runtime": {jsx: (type, props) => ({type, props})},
        "@/context/localMode": {useLocalMode: () => ({activeSource: "cloud"})},
        "@/context/auth": {useAuth: () => ({loggedIn: true, session: signedSession()})},
        "@/constants/PLACEHOLDER_GROUPS.TSX": {}, "@/services/localData": {},
        "@/services/groupsApi": {
            listGroups: () => pending.promise,
            listMemberships: async () => [{id: "old", group_id: "a"}, {id: "gone", group_id: "b"}, {id: "kept", group_id: "b"}],
            watchGroups: (_, __, hasRow) => { known = hasRow; },
        },
        "@/hooks/useUserGames": {useUserGames: () => ({confirmedGames: []})},
    });
    GroupsProvider({});
    assert.equal(known("groups", "a"), false);
    assert.equal(known("game_groups", "gone"), false);
    pending.resolve([{id: "a"}, {id: "b"}]);
    await tick(0);
    assert.equal(state.error, null);
    assert.deepEqual(state.groups, [{id: "b"}]);
    assert.deepEqual(state.gameGroups, [{id: "kept", group_id: "b"}]);
});
