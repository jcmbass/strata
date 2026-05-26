import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { CanvasProvider } from "../context/CanvasContext";
import { Card } from "../components/cards/Card";
import type { CardData } from "../types";

const mockCard: CardData = {
  id: "test-1",
  position: { x: 100, y: 100 },
  size: { width: 320, height: 200 },
  title: "Test Pipeline",
  content: [
    { kind: "text", text: "Test content for the card." },
  ],
  serviceIcons: [
    { id: "gh", name: "GitHub Actions", label: "Actions", color: "#a855f7" },
  ],
  connectedTo: [],
};

function renderCard(card: CardData = mockCard) {
  return render(
    <CanvasProvider>
      <Card card={card} />
    </CanvasProvider>
  );
}

describe("Card", () => {
  it("renders card title", () => {
    renderCard();
    expect(screen.getByText("Test Pipeline")).toBeInTheDocument();
  });

  it("renders card content area", () => {
    renderCard();
    // Content is rendered via Pretext rich-inline fragments inside the card body
    const region = screen.getByRole("region", { name: /Test Pipeline/i });
    expect(region).toBeInTheDocument();
  });

  it("auto-detects tech from title when none is provided", () => {
    // "Test Pipeline" → matches /test/ → vitest
    renderCard();
    expect(screen.getAllByText("Vitest").length).toBeGreaterThan(0);
  });

  it("uses explicit tech hint when provided", () => {
    renderCard({ ...mockCard, tech: "docker", title: "Custom Step" });
    expect(screen.getAllByText("Docker").length).toBeGreaterThan(0);
  });

  it("shows idle hint when no run has happened", () => {
    renderCard();
    expect(screen.getByText(/press ▶ to simulate/i)).toBeInTheDocument();
  });

  it("has resize handles with ARIA labels", () => {
    renderCard();
    expect(screen.getByLabelText("Resize from se corner")).toBeInTheDocument();
    expect(screen.getByLabelText("Resize from nw corner")).toBeInTheDocument();
    expect(screen.getByLabelText("Resize from sw corner")).toBeInTheDocument();
    expect(screen.getByLabelText("Resize from ne corner")).toBeInTheDocument();
  });

  it("has correct ARIA region role", () => {
    renderCard();
    expect(
      screen.getByRole("region", { name: /Test Pipeline/i })
    ).toBeInTheDocument();
  });
});
