export type WheelAction = "magnify" | "zoom" | "scrollCanvas" | "panTime" | "native";

/**
 * What a mouse-wheel or trackpad event over the timeline does. Only a deliberate gesture is taken over
 * (pinch, Cmd, Shift, a mostly-horizontal swipe); a plain vertical wheel is left to the browser so the
 * page can scroll while the pointer is over the graph.
 */
export function wheelAction(
  e: { deltaX: number; deltaY: number; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean },
  magnified: boolean
): WheelAction {
  if (e.ctrlKey) return "zoom";
  if (e.metaKey) return "magnify";
  if (magnified) return "scrollCanvas";
  if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return "panTime";
  return "native";
}
