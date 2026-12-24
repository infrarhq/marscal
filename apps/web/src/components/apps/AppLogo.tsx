import { Icon } from "../icons";
import claude from "./claude.svg";
import claudeCode from "./claude-code.svg";
import codex from "./codex.png";
import openai from "./openai.png";

/**
 * By the address that Marscal verified, because any app can call itself Claude. The name only
 * tells apart the apps of one company, which come from the same address.
 */
const LOGOS: Record<string, { logo: string; apps: Record<string, string> }> = {
  "claude.ai": { logo: claude, apps: { "Claude Code": claudeCode } },
  "chatgpt.com": { logo: openai, apps: { Codex: codex } },
};

/** The logo of a well known app, for a place that also shows its name. */
export function AppLogo({ host, name, size = 20 }: { host: string; name: string; size?: number }) {
  const known = LOGOS[host];
  return known ? (
    <img
      className="app-logo"
      src={known.apps[name] ?? known.logo}
      width={size}
      height={size}
      alt=""
    />
  ) : (
    <Icon name="zap" size={16} />
  );
}
