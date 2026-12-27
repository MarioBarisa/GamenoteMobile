import {createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState} from "react";
import {AppState} from "react-native";
import {requireSession, supabase} from "@/services/supabase";
import type {Session, User} from "@supabase/supabase-js";
import * as supabaseAuth from "@/services/supabaseAuth";
import {sameSession, sessionClaims, sessionPhase, verifiedTotp} from "@/services/authSession";
import {isCloudSourceAvailable, useSettings} from "@/context/settings";
import {checkCurrentPassword, inspectSession, recoveryCodes, verifyTotp} from "@/services/mfa";

type Phase = "starting" | "checking" | "guest" | "mfa" | "ready" | "error";
type Snapshot = {phase: Phase; session: Session | null; user: User | null};
type PasswordResult = {success: boolean; error?: string};

function useAuthState() {
  const {activeSource, localSettingsLoaded} = useSettings();
  const cloudActive = localSettingsLoaded && activeSource === "cloud";
  const [source, setSource] = useState(activeSource);
  const [knownCloudUserId, setKnownCloudUserId] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot>({phase: "starting", session: null, user: null});
  const current = useRef(snapshot);
  if (source !== activeSource) {
    setSource(activeSource);
    setSnapshot({phase: "starting", session: null, user: null});
  }
  const revision = useRef(0);
  const verifiedAt = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [recoveredSession, setRecoveredSession] = useState<Session | null>(null);
  const signingIn = useRef(false);
  const deleting = useRef(false);
  const closedSessionId = useRef<string | undefined>(undefined);
  const [profileSession, setProfileSession] = useState<Session | null>(null);

  const publish = useCallback((next: Snapshot) => {
    if (!isCloudSourceAvailable()) return;
    current.current = next;
    if (next.phase === "ready" || next.phase === "guest") setKnownCloudUserId(next.user?.id ?? null);
    setSnapshot(next);
  }, []);

  const checkSession = useCallback((session: Session | null) => {
    if (!isCloudSourceAvailable()) return;
    if (session && closedSessionId.current && sessionClaims(session).session_id === closedSessionId.current) {
      if (current.current.session && !sameSession(current.current.session, session)) return;
      session = null;
    }
    clearTimeout(timer.current);
    const check = ++revision.current;
    if (!session) {
      setRecoveredSession(null);
      setProfileSession(null);
      publish({phase: "guest", session: null, user: null});
      return;
    }

    const previous = current.current;
    const same = sameSession(previous.session, session);
    if (!same) {
      setRecoveredSession(null);
      setProfileSession(signingIn.current ? session : null);
    }
    const nextAal = sessionClaims(session).aal;
    const hasPendingTotp = nextAal === "aal1" && verifiedTotp(session.user).length > 0;
    const keepReady = same && previous.phase === "ready" && previous.session && !hasPendingTotp
        && (sessionClaims(previous.session).aal === nextAal || nextAal === "aal2");
    const keepMfa = same && previous.phase === "mfa";
    if (keepReady || keepMfa) {
      publish({...previous, session});
    } else {
      publish({phase: previous.phase === "starting" ? "starting" : "checking", session, user: null});
    }

    // Supabase pozivi izvan auth callbacka.
    timer.current = setTimeout(async () => {
      const timeout = setTimeout(() => {
        if (check !== revision.current) return;
        revision.current++;
        if (!keepReady) publish({phase: "error", session, user: null});
      }, 10000);
      try {
        const user = await inspectSession(session);
        if (check !== revision.current) return;
        const phase = sessionPhase(session, user);
        if (phase === "ready") verifiedAt.current = Date.now();
        publish({phase, session, user});
      } catch {
        if (check === revision.current && !keepReady) publish({phase: "error", session, user: null});
      } finally {
        clearTimeout(timeout);
      }
    }, 0);
  }, [publish]);

  const cancelSessionCheck = useCallback(() => {
    revision.current++;
    clearTimeout(timer.current);
  }, []);

  const restoreSession = useCallback(async () => {
    const check = revision.current;
    try {
      const {data, error} = await supabase.auth.getSession();
      if (error) throw error;
      if (check === revision.current) checkSession(data.session);
    } catch {
      if (check === revision.current && !current.current.session) {
        publish({phase: "error", session: null, user: null});
      }
    }
  }, [checkSession, publish]);

  useEffect(() => {
    if (!cloudActive) return;
    current.current = {phase: "starting", session: null, user: null};
    let active = true;
    let foreground = AppState.currentState !== "background";
    const initializing = supabase.auth.initialize();
    const {data: {subscription}} = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      // Neuspjela obnova također šalje praznu sesiju.
      if (event === "INITIAL_SESSION" && !session) {
        if (current.current.phase === "starting" && !current.current.session) {
          timer.current = setTimeout(() => void restoreSession(), 0);
        }
        return;
      }
      checkSession(session);
    });
    const startupFailed = () => {
      if (active && current.current.phase === "starting" && !current.current.session) {
        publish({phase: "error", session: null, user: null});
      }
    };
    const syncRefresh = () => {
      if (!active || !isCloudSourceAvailable()) return;
      return foreground ? supabase.auth.startAutoRefresh() : supabase.auth.stopAutoRefresh();
    };
    initializing.then(result => {
      if (result?.error) startupFailed();
      return syncRefresh();
    }).catch(startupFailed);
    const watchdog = setTimeout(startupFailed, 10000);
    const appState = AppState.addEventListener("change", state => {
      if (state !== "active" && state !== "background") return;
      const wasForeground = foreground;
      foreground = state === "active";
      if (foreground !== wasForeground) void syncRefresh()?.catch(startupFailed);
      if (foreground && current.current.phase !== "guest") void restoreSession();
    });
    return () => {
      active = false;
      cancelSessionCheck();
      void supabase.auth.stopAutoRefresh();
      clearTimeout(watchdog);
      appState.remove();
      subscription.unsubscribe();
    };
  }, [cancelSessionCheck, checkSession, cloudActive, publish, restoreSession]);

  const refreshSecurity = useCallback(async (reason?: "focus") => {
    if (!isCloudSourceAvailable()) return;
    if (reason === "focus" && current.current.phase === "ready" && Date.now() - verifiedAt.current < 1000) return;
    const expected = current.current.session;
    if (!expected) {
      if (current.current.phase === "error") await restoreSession();
      return;
    }
    const check = revision.current;
    const session = await requireSession(expected);
    if (check === revision.current) checkSession(session);
  }, [checkSession, restoreSession]);

  const pendingSession = cloudActive && snapshot.phase === "mfa" ? snapshot.session : null;
  const session = cloudActive && snapshot.phase === "ready" ? snapshot.session : null;
  const user = session ? snapshot.user : null;
  const totpFactors = cloudActive && snapshot.user ? verifiedTotp(snapshot.user) : [];

  const verifySignIn = async (factorId: string, code: string) => {
    if (!pendingSession || !totpFactors.some(factor => factor.id === factorId)) throw new Error("session");
    await verifyTotp(pendingSession, factorId, code);
  };

  const recoverSignIn = async (code: string) => {
    if (!pendingSession) throw new Error("session");
    if (!sameSession(recoveredSession, pendingSession)) {
      const result = await recoveryCodes(pendingSession, {action: "recover", code});
      if (!result.recovered) throw new Error("unavailable");
      await requireSession(pendingSession);
      setRecoveredSession(pendingSession);
    }
    const {data, error} = await supabase.auth.refreshSession();
    if (error || !data.session || !sameSession(pendingSession, data.session)) throw new Error("recoveryRefresh");
  };

  const cancelSignIn = async () => {
    if (!isCloudSourceAvailable() || snapshot.session !== current.current.session) return;
    if (!snapshot.session && current.current.phase !== "error") return;
    const {error} = await supabase.auth.signOut({scope: "local"});
    // SIGNED_OUT potvrđuje brisanje i bez mreže.
    if (error && current.current.phase !== "guest") throw error;
  };

  const deleteAccount = async () => {
    if (!session || !isCloudSourceAvailable() || deleting.current || current.current.phase !== "ready"
        || !sameSession(session, current.current.session)) return {outcome: "failed" as const};
    deleting.current = true;
    try {
      const outcome = await supabaseAuth.deleteAccount(session);
      if (outcome === "failed") return {outcome};

      closedSessionId.current = sessionClaims(session).session_id;
      if (sameSession(session, current.current.session)) checkSession(null);
      try {
        await supabaseAuth.clearAccountSession(session);
        return {outcome};
      } catch {
        return {outcome, retrySignOut: () => supabaseAuth.clearAccountSession(session)};
      }
    } finally {
      deleting.current = false;
    }
  };

  const updatePassword = async (
    password: string, currentPassword: string, cancelled: () => boolean = () => false,
  ): Promise<PasswordResult> => {
    if (!session || !currentPassword || cancelled()) return {success: false};
    await requireSession(session);
    await checkCurrentPassword(session, currentPassword);
    if (cancelled()) return {success: false};
    return supabaseAuth.updatePassword(password, currentPassword);
  };

  const signIn = async (email: string, password: string) => {
    if (signingIn.current) return {success: false, error: undefined};
    signingIn.current = true;
    try {
      return await supabaseAuth.signIn(email, password);
    } finally {
      signingIn.current = false;
    }
  };

  const acknowledgeProfile = useCallback(() => {
    setRecoveredSession(null);
    setProfileSession(null);
  }, []);

  return {
    loggedIn: Boolean(session),
    user,
    session,
    username: user?.user_metadata?.name ?? user?.email?.split("@")[0] ?? "",
    avatarUrl: user?.user_metadata?.avatar_url ?? "",
    phase: activeSource === "local" ? "guest" as const : snapshot.phase,
    knownCloudUserId,
    totpFactors,
    refreshSecurity,
    verifySignIn,
    recoverSignIn,
    cancelSignIn,
    updatePassword,
    openRecoveredProfile: sameSession(recoveredSession, session),
    openProfileAfterSignIn: sameSession(profileSession, session),
    acknowledgeProfile,
    signIn,
    signUp: supabaseAuth.signUp,
    signOut: supabaseAuth.signOut,
    updateUsername: supabaseAuth.updateUsername,
    updateAvatar: supabaseAuth.updateAvatar,
    deleteAccount,
  };
}

const AuthContext = createContext<ReturnType<typeof useAuthState> | undefined>(undefined);

export function AuthProvider({children}: {children: ReactNode}) {
  const value = useAuthState();
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider");
  return context;
}
