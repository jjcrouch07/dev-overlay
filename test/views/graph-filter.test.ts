import { describe, it, expect, vi } from "vitest";
import { renderGraphFilter } from "../../src/views/graph-filter";

const epochStartMs = Date.parse("2026-01-01T00:00:00Z");
const epochEndMs = Date.parse("2026-01-31T00:00:00Z");

describe("renderGraphFilter", () => {
  it("defaults the date inputs to the initial filter range", () => {
    const container = document.createElement("div");
    renderGraphFilter(
      container,
      { epochStartMs, epochEndMs, initialFilterStartMs: epochStartMs, initialFilterEndMs: epochEndMs },
      { onRangeChange: vi.fn() }
    );
    const startInput = container.querySelector(".cd-filter-date-start") as HTMLInputElement;
    const endInput = container.querySelector(".cd-filter-date-end") as HTMLInputElement;
    expect(startInput.value).toBe("2026-01-01");
    expect(endInput.value).toBe("2026-01-31");
  });

  it("typing a new start date calls onRangeChange with the new bounds", () => {
    const container = document.createElement("div");
    const onRangeChange = vi.fn();
    renderGraphFilter(
      container,
      { epochStartMs, epochEndMs, initialFilterStartMs: epochStartMs, initialFilterEndMs: epochEndMs },
      { onRangeChange }
    );
    const startInput = container.querySelector(".cd-filter-date-start") as HTMLInputElement;
    startInput.value = "2026-01-10";
    startInput.dispatchEvent(new Event("change"));
    expect(onRangeChange).toHaveBeenCalledWith(Date.parse("2026-01-10T00:00:00.000Z"), epochEndMs);
  });

  it("typing a new end date calls onRangeChange with the new bounds", () => {
    const container = document.createElement("div");
    const onRangeChange = vi.fn();
    renderGraphFilter(
      container,
      { epochStartMs, epochEndMs, initialFilterStartMs: epochStartMs, initialFilterEndMs: epochEndMs },
      { onRangeChange }
    );
    const endInput = container.querySelector(".cd-filter-date-end") as HTMLInputElement;
    endInput.value = "2026-01-20";
    endInput.dispatchEvent(new Event("change"));
    // Inclusive of the whole picked day — just before the next day's UTC midnight — so a
    // commit made later on Jan 20 isn't silently excluded.
    expect(onRangeChange).toHaveBeenCalledWith(
      epochStartMs,
      Date.parse("2026-01-20T00:00:00.000Z") + 24 * 60 * 60 * 1000 - 1
    );
  });

  it("dragging the start handle updates the range and calls onRangeChange", () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const onRangeChange = vi.fn();
    renderGraphFilter(
      container,
      { epochStartMs, epochEndMs, initialFilterStartMs: epochStartMs, initialFilterEndMs: epochEndMs },
      { onRangeChange }
    );
    const startHandle = container.querySelector(".cd-filter-handle-start") as unknown as SVGElement;
    startHandle.dispatchEvent(new MouseEvent("mousedown", { clientX: 150 }));
    window.dispatchEvent(new MouseEvent("mousemove", { clientX: 150 }));
    window.dispatchEvent(new MouseEvent("mouseup"));
    expect(onRangeChange).toHaveBeenCalled();
    const [newStart, newEnd] = onRangeChange.mock.calls[onRangeChange.mock.calls.length - 1];
    expect(newStart).toBeGreaterThan(epochStartMs);
    expect(newEnd).toBe(epochEndMs);
    document.body.removeChild(container);
  });

  it("Reset restores the full epoch range and calls onRangeChange", () => {
    const container = document.createElement("div");
    const onRangeChange = vi.fn();
    renderGraphFilter(
      container,
      { epochStartMs, epochEndMs, initialFilterStartMs: epochStartMs + 1000, initialFilterEndMs: epochEndMs - 1000 },
      { onRangeChange }
    );
    (container.querySelector(".cd-filter-reset") as HTMLElement).click();
    expect(onRangeChange).toHaveBeenCalledWith(epochStartMs, epochEndMs);
  });

  it("setRange() on the returned handle updates the date inputs without calling onRangeChange", () => {
    const container = document.createElement("div");
    const onRangeChange = vi.fn();
    const handle = renderGraphFilter(
      container,
      { epochStartMs, epochEndMs, initialFilterStartMs: epochStartMs, initialFilterEndMs: epochEndMs },
      { onRangeChange }
    );
    handle.setRange(epochStartMs, epochStartMs + 24 * 60 * 60 * 1000);
    const endInput = container.querySelector(".cd-filter-date-end") as HTMLInputElement;
    expect(endInput.value).toBe("2026-01-02");
    expect(onRangeChange).not.toHaveBeenCalled();
  });

  it("picking the same start and end date does not collapse the filter to zero width", () => {
    const container = document.createElement("div");
    const onRangeChange = vi.fn();
    renderGraphFilter(
      container,
      { epochStartMs, epochEndMs, initialFilterStartMs: epochStartMs, initialFilterEndMs: epochEndMs },
      { onRangeChange }
    );
    const startInput = container.querySelector(".cd-filter-date-start") as HTMLInputElement;
    const endInput = container.querySelector(".cd-filter-date-end") as HTMLInputElement;
    startInput.value = "2026-01-10";
    startInput.dispatchEvent(new Event("change"));
    endInput.value = "2026-01-10";
    endInput.dispatchEvent(new Event("change"));
    const [finalStart, finalEnd] = onRangeChange.mock.calls[onRangeChange.mock.calls.length - 1];
    expect(finalEnd).toBeGreaterThan(finalStart);
  });
});
