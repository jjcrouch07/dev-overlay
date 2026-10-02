import { describe, it, expect } from "vitest";
import { laneMergeSentence } from "../../src/views/merge-route-text";
import type { GraphLane } from "../../src/types";

const lane = (over: Partial<GraphLane>): GraphLane => ({ index: 1, branchName: "feat", merged: true, branchPointHash: null, mergeCommitHash: null, ...over });

describe("laneMergeSentence", () => {
  it("says nothing for the trunk", () => {
    expect(laneMergeSentence({ lane: lane({ index: 0 }), mainLabel: "main", unmerged: false })).toBe("");
  });
  it("says when a branch entered main", () => {
    expect(laneMergeSentence({ lane: lane({}), mainLabel: "main", mergeDate: "Jan 5", unmerged: false })).toBe("in main, entered Jan 5");
  });
  it("says which branch it went through", () => {
    expect(laneMergeSentence({ lane: lane({}), mainLabel: "main", mergeDate: "Jan 5", mergedHereInto: "alpha", unmerged: false })).toBe(
      "in main through alpha, merged into it Jan 5"
    );
  });
  it("says plainly when a branch has not merged", () => {
    expect(laneMergeSentence({ lane: lane({ merged: false }), mainLabel: "main", unmerged: true })).toBe("not merged into main");
    expect(laneMergeSentence({ lane: lane({ merged: false }), mainLabel: "main", unmerged: false })).toBe("");
  });
});
