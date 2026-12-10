import { ArrowLeft, FileQuestion } from "lucide-react";

export function NotFoundPage({ onNavigateHome }: { onNavigateHome: () => void }) {
  return (
    <div className="mx-auto flex max-w-xl flex-col items-center gap-5 px-4 py-24 text-center md:py-32">
      <FileQuestion className="h-12 w-12 text-[var(--color-fossil-gray)]" aria-hidden />
      <p className="text-eyebrow">404</p>
      <h1 className="text-heading font-semibold tracking-tight">This page doesn't exist</h1>
      <p className="text-body text-[var(--color-fossil-gray)]">
        The link may be mistyped, or the page may have moved. Start a new analysis from the home page.
      </p>
      <button type="button" className="glass-button" onClick={onNavigateHome}>
        <ArrowLeft className="h-4 w-4" aria-hidden />
        Back to home
      </button>
    </div>
  );
}
