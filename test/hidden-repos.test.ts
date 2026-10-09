import { describe, it, expect } from "vitest";
import { filterHidden, addHidden, removeHidden } from "../src/hidden-repos";

describe("hidden repos", () => {
  const repos = [{ path: "/v/a" }, { path: "/v/b" }];

  it("filterHidden drops repos whose path is hidden", () => {
    expect(filterHidden(repos, ["/v/b"])).toEqual([{ path: "/v/a" }]);
  });

  it("filterHidden keeps everything when nothing is hidden", () => {
    expect(filterHidden(repos, [])).toEqual(repos);
  });

  it("addHidden appends once and never duplicates", () => {
    expect(addHidden(["/v/a"], "/v/b")).toEqual(["/v/a", "/v/b"]);
    expect(addHidden(["/v/a"], "/v/a")).toEqual(["/v/a"]);
  });

  it("removeHidden removes only the given path", () => {
    expect(removeHidden(["/v/a", "/v/b"], "/v/a")).toEqual(["/v/b"]);
  });
});
