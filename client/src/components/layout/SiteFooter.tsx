import type { MouseEvent } from "react";
import { navigatePage, ROUTE_PATHS, type NavPage } from "../../lib/routes";
import { EngravedTrainScene } from "./EngravedTrainScene";

const REPO_URL = "https://github.com/Rashal10/DecoDoc";

type FooterLink =
  | { label: string; page: NavPage; hash?: string }
  | { label: string; href: string }
  | { label: string; action: "top" };

const COLUMNS: { title: string; links: FooterLink[] }[] = [
  {
    title: "Explore",
    links: [
      { label: "Analyze a paper", page: "home", hash: "analyze" },
      { label: "Semantic search", page: "search" },
      { label: "Library", page: "library" },
    ],
  },
  {
    title: "Study",
    links: [
      { label: "Review decks", page: "review" },
      { label: "Saved papers", page: "library", hash: "library-saved" },
      { label: "Recent papers", page: "library", hash: "library-recent" },
    ],
  },
  {
    title: "Project",
    links: [
      { label: "Source code", href: REPO_URL },
      { label: "Report an issue", href: `${REPO_URL}/issues` },
      { label: "Back to top", action: "top" },
    ],
  },
];

function goTo(page: NavPage, hash?: string) {
  navigatePage(page);
  if (!hash) return;
  // Let the new page render before scrolling to the section.
  window.requestAnimationFrame(() =>
    window.requestAnimationFrame(() => document.getElementById(hash)?.scrollIntoView({ behavior: "smooth" })),
  );
}

function isPlainClick(event: MouseEvent) {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

export function SiteFooter() {
  const year = new Date().getFullYear();

  return (
    <footer className="site-footer">
      <div className="site-footer-inner">
        <div className="site-footer-brand">
          <a
            href="/"
            className="site-footer-logo"
            onClick={(e) => {
              if (!isPlainClick(e)) return;
              e.preventDefault();
              navigatePage("home");
            }}
          >
            <img src="/images/decodoc-logo.png" alt="" className="site-footer-logo-mark" draggable={false} />
            <span>DecoDoc</span>
          </a>
          <p className="site-footer-tagline">
            The quiet way through dense research. Paste a paper and leave with the summary, the
            methods and the questions worth asking.
          </p>
          <p className="site-footer-copy">
            © {year} DecoDoc · Made by <span className="site-footer-credit-name">Rashal</span>
          </p>
        </div>

        <nav className="site-footer-columns" aria-label="Footer">
          {COLUMNS.map((col) => (
            <div key={col.title} className="site-footer-col">
              <h2 className="site-footer-col-title">{col.title}</h2>
              <ul>
                {col.links.map((link) => (
                  <li key={link.label}>
                    {"page" in link ? (
                      <a
                        href={ROUTE_PATHS[link.page] + (link.hash ? `#${link.hash}` : "")}
                        className="site-footer-link"
                        onClick={(e) => {
                          if (!isPlainClick(e)) return;
                          e.preventDefault();
                          goTo(link.page, link.hash);
                        }}
                      >
                        {link.label}
                      </a>
                    ) : "href" in link ? (
                      <a href={link.href} className="site-footer-link" target="_blank" rel="noreferrer">
                        {link.label}
                      </a>
                    ) : (
                      <button
                        type="button"
                        className="site-footer-link"
                        onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
                      >
                        {link.label}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </div>

      <EngravedTrainScene />
    </footer>
  );
}
