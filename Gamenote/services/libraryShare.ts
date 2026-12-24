import type {Session} from "@supabase/supabase-js";
import {requireSession, supabase} from "./supabase";

export const SHARE_SCOPES = ["none", "library", "all"] as const;
export type ShareScope = typeof SHARE_SCOPES[number];
export type ShareSettings = {username: string | null; share_scope: ShareScope};
const RESERVED_USERNAMES = [
    "library", "games", "groups", "stats", "profile", "login", "register", "shared", "privacy", "tos",
    "about", "contact", "add-game", "game", "edit-game", "api-games", "theme-settings", "reset-password",
    "importers", "u", "api", "assets", "admin", "support", "www", "app",
];

export function normalizeUsername(value: string) {
    return value.trim().toLowerCase();
}

export function usernameError(username: string) {
    if (!/^[a-z0-9][a-z0-9_-]{2,29}$/.test(username)) return "libraryShare.invalid";
    if (RESERVED_USERNAMES.includes(username)) return "libraryShare.reserved";
    return "";
}

function validShareSettings(value: unknown): value is ShareSettings {
    if (!value || typeof value !== "object" || !("share_scope" in value) || !("username" in value)) return false;
    const {share_scope, username} = value;
    if (share_scope === "none" && (username === null || username === "")) return true;
    if (share_scope !== "none" && share_scope !== "library" && share_scope !== "all") return false;
    return typeof username === "string" && !usernameError(username);
}

export function publicProfileUrl(saved: ShareSettings | null, scope: ShareScope) {
    if (scope === "none" || !validShareSettings(saved) || scope !== saved.share_scope) return "";
    return `https://gamenote.eu/${saved.username}`;
}

export function publicGroupUrl(saved: ShareSettings | null, groupId: string) {
    if (!saved || saved.share_scope === "none" || !groupId) return "";
    const profile = publicProfileUrl(saved, saved.share_scope);
    return profile ? `${profile}?tab=groups&group=${encodeURIComponent(groupId)}` : "";
}

export async function loadShareSettings(userId: string, signal?: AbortSignal): Promise<ShareSettings> {
    let request = supabase.from("library_shares").select("username,share_scope").eq("user_id", userId);
    if (signal) request = request.abortSignal(signal);
    const {data, error} = await request.maybeSingle();
    if (error || (data !== null && !validShareSettings(data))) throw new Error("libraryShare.loadError");
    return data ?? {username: null, share_scope: "none"};
}

export async function saveShareSettings(session: Session, saved: ShareSettings, username: string, scope: ShareScope): Promise<ShareSettings> {
    let proposedUsername = null;
    if (!saved.username && scope !== "none") {
        proposedUsername = normalizeUsername(username);
        const validationError = usernameError(proposedUsername);
        if (validationError) throw new Error(validationError);
        const {data, error} = await supabase.rpc("check_library_username", {p_username: proposedUsername});
        if (error) throw new Error("libraryShare.checkError");
        if (data?.available !== true) throw new Error("libraryShare.taken");
    }
    await requireSession(session);
    const {data, error} = await supabase.rpc("save_library_share", {
        p_username: proposedUsername, p_scope: scope,
    });
    if (error?.code === "23505") throw new Error("libraryShare.taken");
    if (error || !validShareSettings(data) || data.share_scope !== scope) throw new Error("libraryShare.saveError");
    if (scope !== "none" && data.username !== (saved.username || proposedUsername)) throw new Error("libraryShare.saveError");
    return data;
}
