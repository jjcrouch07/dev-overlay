const SVG_NS = "http://www.w3.org/2000/svg";
const BRUSH_WIDTH = 300;
const BRUSH_HEIGHT = 16;
const MIN_FILTER_RANGE_MS = 2_000; // matches repo-detail-render.ts's MIN_VISIBLE_RANGE_MS zoom-in floor
const ONE_DAY_MS = 24 * 60 * 60 * 1000;

export interface GraphFilterOptions {
  epochStartMs: number;
  epochEndMs: number;
  initialFilterStartMs: number;
  initialFilterEndMs: number;
}

export interface GraphFilterCallbacks {
  onRangeChange: (filterStartMs: number, filterEndMs: number) => void;
}

export interface GraphFilterHandle {
  setRange(startMs: number, endMs: number): void;
}

function toDateInputValue(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function renderGraphFilter(
  container: HTMLElement,
  options: GraphFilterOptions,
  callbacks: GraphFilterCallbacks
): GraphFilterHandle {
  const { epochStartMs, epochEndMs } = options;
  const totalRangeMs = Math.max(1, epochEndMs - epochStartMs);
  let filterStartMs = options.initialFilterStartMs;
  let filterEndMs = options.initialFilterEndMs;

  const wrapper = document.createElement("div");
  wrapper.className = "cd-graph-filter";

  const brushSvg = document.createElementNS(SVG_NS, "svg");
  brushSvg.setAttribute("class", "cd-filter-brush");
  brushSvg.setAttribute("viewBox", `0 0 ${BRUSH_WIDTH} ${BRUSH_HEIGHT}`);
  brushSvg.setAttribute("width", String(BRUSH_WIDTH));
  brushSvg.setAttribute("height", String(BRUSH_HEIGHT));

  const track = document.createElementNS(SVG_NS, "rect");
  track.setAttribute("class", "cd-filter-track");
  track.setAttribute("x", "0");
  track.setAttribute("y", "6");
  track.setAttribute("width", String(BRUSH_WIDTH));
  track.setAttribute("height", "4");
  brushSvg.appendChild(track);

  const selectedRange = document.createElementNS(SVG_NS, "rect");
  selectedRange.setAttribute("class", "cd-filter-selected");
  selectedRange.setAttribute("y", "6");
  selectedRange.setAttribute("height", "4");
  brushSvg.appendChild(selectedRange);

  const startHandle = document.createElementNS(SVG_NS, "rect");
  startHandle.setAttribute("class", "cd-filter-handle cd-filter-handle-start");
  startHandle.setAttribute("width", "6");
  startHandle.setAttribute("height", String(BRUSH_HEIGHT));
  startHandle.setAttribute("y", "0");
  brushSvg.appendChild(startHandle);

  const endHandle = document.createElementNS(SVG_NS, "rect");
  endHandle.setAttribute("class", "cd-filter-handle cd-filter-handle-end");
  endHandle.setAttribute("width", "6");
  endHandle.setAttribute("height", String(BRUSH_HEIGHT));
  endHandle.setAttribute("y", "0");
  brushSvg.appendChild(endHandle);

  const dateRow = document.createElement("div");
  dateRow.className = "cd-filter-dates";
  const startInput = document.createElement("input");
  startInput.type = "date";
  startInput.className = "cd-filter-date-start";
  const endInput = document.createElement("input");
  endInput.type = "date";
  endInput.className = "cd-filter-date-end";
  const resetButton = document.createElement("button");
  resetButton.type = "button";
  resetButton.className = "cd-filter-reset";
  resetButton.textContent = "Reset";
  dateRow.append(startInput, endInput, resetButton);

  wrapper.append(brushSvg, dateRow);
  container.appendChild(wrapper);

  function msToBrushX(ms: number): number {
    return ((ms - epochStartMs) / totalRangeMs) * BRUSH_WIDTH;
  }
  function brushXToMs(x: number): number {
    const fraction = Math.min(1, Math.max(0, x / BRUSH_WIDTH));
    return epochStartMs + fraction * totalRangeMs;
  }

  function syncUI(): void {
    const startX = msToBrushX(filterStartMs);
    const endX = msToBrushX(filterEndMs);
    startHandle.setAttribute("x", String(startX - 3));
    endHandle.setAttribute("x", String(endX - 3));
    selectedRange.setAttribute("x", String(startX));
    selectedRange.setAttribute("width", String(Math.max(0, endX - startX)));
    startInput.value = toDateInputValue(filterStartMs);
    endInput.value = toDateInputValue(filterEndMs);
  }
  syncUI();

  function applyRange(newStartMs: number, newEndMs: number): void {
    let s = Math.max(epochStartMs, Math.min(newStartMs, newEndMs));
    let e = Math.min(epochEndMs, Math.max(newStartMs, newEndMs));
    if (e - s < MIN_FILTER_RANGE_MS) {
      const mid = (s + e) / 2;
      s = Math.max(epochStartMs, mid - MIN_FILTER_RANGE_MS / 2);
      e = Math.min(epochEndMs, s + MIN_FILTER_RANGE_MS);
      s = Math.max(epochStartMs, e - MIN_FILTER_RANGE_MS); // reclamp if e got capped by epochEndMs
    }
    filterStartMs = s;
    filterEndMs = e;
    syncUI();
    callbacks.onRangeChange(filterStartMs, filterEndMs);
  }

  function dragHandle(which: "start" | "end") {
    return (downEvent: MouseEvent) => {
      downEvent.preventDefault();
      const rect = brushSvg.getBoundingClientRect();
      const onMove = (moveEvent: MouseEvent): void => {
        const rectWidth = rect.width || BRUSH_WIDTH;
        const x = ((moveEvent.clientX - rect.left) / rectWidth) * BRUSH_WIDTH;
        const ms = brushXToMs(x);
        if (which === "start") applyRange(ms, filterEndMs);
        else applyRange(filterStartMs, ms);
      };
      const onUp = (): void => {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    };
  }
  startHandle.addEventListener("mousedown", dragHandle("start"));
  endHandle.addEventListener("mousedown", dragHandle("end"));

  startInput.addEventListener("change", () => {
    const ms = Date.parse(startInput.value);
    if (!Number.isNaN(ms)) applyRange(ms, filterEndMs);
  });
  endInput.addEventListener("change", () => {
    const ms = Date.parse(endInput.value);
    // Date.parse("YYYY-MM-DD") lands on that day's UTC midnight — the START of the day, not the
    // end. Treating the picked end date as that exact instant excludes every commit actually
    // made on it, so extend to just before the next day's midnight.
    if (!Number.isNaN(ms)) applyRange(filterStartMs, ms + ONE_DAY_MS - 1);
  });
  resetButton.addEventListener("click", () => applyRange(epochStartMs, epochEndMs));

  return {
    setRange(startMs: number, endMs: number): void {
      filterStartMs = startMs;
      filterEndMs = endMs;
      syncUI();
    },
  };
}
