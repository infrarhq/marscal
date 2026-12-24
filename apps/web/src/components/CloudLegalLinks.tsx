import { useT } from "../i18n";
import { useSession } from "../session";

/** These notices identify the managed service's supplier, not self-hosted operators. */
export function CloudLegalLinks({ compact = false }: { compact?: boolean }) {
  const t = useT();
  const { config, me } = useSession();
  if (config?.deployment !== "cloud" && me?.deployment !== "cloud") return null;

  const links = compact ? ["legal"] : ["terms", "privacy", "cookies"];
  return (
    <nav className="cloud-legal-links" aria-label={t("legal.documents")}>
      {links.map((page) => (
        <a
          key={page}
          href={`https://marscal.io/${page}/`}
          target="_blank"
          rel="noopener noreferrer"
          hrefLang="en"
          title={t("legal.english")}
        >
          {t(`legal.${page}`)}
          <span className="sr-only"> ({t("legal.english")})</span>
        </a>
      ))}
    </nav>
  );
}
