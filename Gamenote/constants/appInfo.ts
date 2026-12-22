import Constants from "expo-constants";

const config = Constants.expoConfig;
const buildNumber = Constants.platform?.ios?.buildNumber ?? config?.ios?.buildNumber;
const hash = config?.extra?.gitCommit;
const commit = typeof hash === "string" && /^[a-f0-9]{7}$/.test(hash) ? hash : undefined;

export const appVersion = config?.version ?? "–";
export const appBuild = [buildNumber, commit].filter(Boolean).join(" · ") || "–";
