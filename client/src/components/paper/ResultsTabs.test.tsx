import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { analysisFixture } from "../../test/fixtures";
import { buildTabGroups, ResultsTabs, scoreDataFor } from "./ResultsTabs";

vi.mock("./RelatedPapers", () => ({ RelatedPapers: () => <div>related list</div> }));

describe("ResultsTabs", () => {
  it("hides quiz answers until the reader asks for them", () => {
    render(<ResultsTabs result={analysisFixture()} activeTab="summary" onTabChange={() => undefined} />);
    expect(screen.getByText("What replaces recurrence?")).toBeInTheDocument();
    expect(screen.queryByText("Self-attention.")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /show answer: what replaces recurrence/i }));
    expect(screen.getByText("Self-attention.")).toBeInTheDocument();
  });

  it("switches tabs within a group and between groups", () => {
    const onTabChange = vi.fn();
    render(<ResultsTabs result={analysisFixture()} activeTab="summary" onTabChange={onTabChange} />);
    fireEvent.click(screen.getByRole("tab", { name: "Hype Radar" }));
    expect(onTabChange).toHaveBeenLastCalledWith("hype");
    fireEvent.click(screen.getByRole("button", { name: /study/i }));
    expect(onTabChange).toHaveBeenLastCalledWith("flashcards");
  });

  it("shows Starter Code only for computer science papers with code", () => {
    expect(buildTabGroups(true).flatMap((g) => g.tabs.map((t) => t.id))).toContain("code");
    expect(buildTabGroups(false).flatMap((g) => g.tabs.map((t) => t.id))).not.toContain("code");

    const onTabChange = vi.fn();
    const biology = analysisFixture({
      title: "A Programmable Dual-RNA-Guided DNA Endonuclease",
      abstract: "CRISPR-Cas systems use RNA guides to cleave DNA in bacteria.",
    });
    render(<ResultsTabs result={biology} activeTab="code" onTabChange={onTabChange} />);
    expect(onTabChange).toHaveBeenCalledWith("summary");
  });

  it("plots only the five 0–100 scores on the compass", () => {
    const metrics = scoreDataFor(analysisFixture()).map((d) => d.metric);
    expect(metrics).toEqual(["Difficulty", "Hype", "Repro", "Industry", "Impact"]);
  });
});
