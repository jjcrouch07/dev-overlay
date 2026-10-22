import { formatCommitDate } from "../format";
import type { GraphLane, MergeRoute, RouteCommit } from "../types";

// A commit on the way into main, exactly as git records it: its message, who made it and when.
export function routeCommitText(commit: RouteCommit): string {
  const when = formatCommitDate(commit.authorDate);
  return `"${commit.message}" (${commit.authorName ? `${commit.authorName}, ${when}` : when})`;
}

function whereCommitLives(onMachine: boolean | undefined, onGithub: boolean | undefined): string {
  return onMachine && onGithub
    ? ", which is on your machine and on GitHub"
    : onGithub
      ? ", which is only on GitHub (you haven't pulled it)"
      : onMachine
        ? ", which is only on your machine (not pushed)"
        : "";
}

/**
 * How a branch got into main, in plain words: the commit on main's own line it first entered at
 * (with its author and date and which main has it), and every merge it passed through to get there.
 * All of it comes straight from the commit history.
 */
export function describeMergeRoute(
  branchName: string,
  mainLabel: string,
  route: MergeRoute,
  mergedInto?: GraphLane["mergedInto"]
): string {
  const entry = route.entry;
  const entryWhere = whereCommitLives(entry.onYourMain, entry.onGithubMain);
  const joinStep = mergedInto ? route.steps.find((step) => step.hash === mergedInto.hash) : undefined;
  if (mergedInto && joinStep) {
    const joinWhere = whereCommitLives(joinStep.onMachine, joinStep.onGithub);
    const via = route.steps.length > 1 ? ` Route: ${route.steps.map(routeCommitText).join(" → ")} → entered.` : "";
    return (
      `${branchName} is in ${mainLabel}. It was merged into ${mergedInto.branchName} at ${routeCommitText(joinStep)}${joinWhere}. ` +
      `${mergedInto.branchName} then entered ${mainLabel} at ${routeCommitText(entry)}${entryWhere}.${via}`
    );
  }
  const via = route.steps.length > 0 ? ` Route: ${route.steps.map(routeCommitText).join(" → ")} → entered.` : "";
  return `${branchName} is in ${mainLabel}. It entered at ${routeCommitText(entry)}${entryWhere}.${via}`;
}

/** The line in a branch's rail tooltip about merging. */
export function laneMergeSentence(input: {
  lane: GraphLane;
  mainLabel: string;
  /** Formatted date of the commit the merge connector lands on, when it is drawn. */
  mergeDate?: string;
  /** Set when the connector lands on a merge into another branch (not on the trunk). */
  mergedHereInto?: string;
  unmerged: boolean;
  /** The branch "not merged" is measured against, when the user chose one other than main. */
  targetLabel?: string;
}): string {
  const { lane, mainLabel, mergeDate, mergedHereInto, unmerged, targetLabel = mainLabel } = input;
  if (lane.index === 0) return "";
  if (lane.merged) {
    if (mergedHereInto) return `in ${mainLabel} through ${mergedHereInto}, merged into it ${mergeDate}`;
    return mergeDate ? `in ${mainLabel}, entered ${mergeDate}` : `in ${mainLabel}`;
  }
  return unmerged ? `not merged into ${targetLabel}` : "";
}
