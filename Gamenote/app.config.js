import {Buffer} from "node:buffer";
import {execFileSync} from "node:child_process";

function shortCommit() {
  let hash = process.env.EAS_BUILD_GIT_COMMIT_HASH?.trim();
  if (!hash && process.env.EAS_BUILD !== "true") {
    try {
      hash = execFileSync("git", ["rev-parse", "--verify", "HEAD"], {
        encoding: "utf8", stdio: "pipe", timeout: 1500,
      }).trim();
    } catch {
      return undefined;
    }
  }
  return hash && /^[a-f0-9]{7,40}$/i.test(hash) ? hash.slice(0, 7).toLowerCase() : undefined;
}

const OBFUSCATION_KEY = [0xA3, 0xB7, 0xC9, 0xD1, 0xE5, 0xF2, 0x08, 0x1C];

function obfuscate(str) {
  return Array.from(str).map((c, i) =>
    c.charCodeAt(0) ^ OBFUSCATION_KEY[i % OBFUSCATION_KEY.length]
  );
}

const url = process.env.SUPABASE_URL?.trim() || '';
const anon = process.env.SUPABASE_ANON_KEY?.trim() || '';
const catalog = (process.env.GAMENOTE_API_KEY || process.env.RAWG_API_KEY || '').trim();

if (process.env.EAS_BUILD_PROFILE === 'production') {
  if (!/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}\/?$/i.test(url) || url.includes('your-project')) {
    throw new Error('Invalid SUPABASE_URL');
  }
  let publicKey = /^sb_publishable_[a-zA-Z0-9_-]{16,}$/.test(anon);
  if (anon.split('.').length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(anon.split('.')[1], 'base64url').toString());
      publicKey = payload.role === 'anon' && (!payload.exp || payload.exp * 1000 > Date.now());
    } catch {
      publicKey = false;
    }
  }
  if (!publicKey) throw new Error('Invalid SUPABASE_ANON_KEY');
  if (!/^[!-~]{8,}$/.test(catalog) || /^(your-|sb_secret_)/i.test(catalog)) {
    throw new Error('Invalid GAMENOTE_API_KEY');
  }
}

export default ({ config }) => ({
  ...config,
  extra: {
    ...config.extra,
    gitCommit: shortCommit(),
    supabaseUrlObfuscated: obfuscate(url),
    supabaseAnonKeyObfuscated: obfuscate(anon),
    catalogKeyObfuscated: obfuscate(catalog),
  },
});
