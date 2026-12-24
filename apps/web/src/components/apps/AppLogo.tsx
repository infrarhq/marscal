import { Icon } from "../icons";
import claude from "./claude.svg";
import openai from "./openai.png";

/** By the address that Marscal verified. Any app can call itself Claude. */
const LOGOS: Record<string, string> = { "claude.ai": claude, "chatgpt.com": openai };

/** The logo of a well known app, for a place that also shows its name. */
export function AppLogo({ host, size = 20 }: { host: string; size?: number }) {
  const src = LOGOS[host];
  return src ? (
    <img className="app-logo" src={src} width={size} height={size} alt="" />
  ) : (
    <Icon name="zap" size={16} />
  );
}
