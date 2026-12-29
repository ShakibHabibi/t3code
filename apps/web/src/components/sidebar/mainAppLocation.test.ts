import { describe, expect, it } from "vite-plus/test";

import { isSidebarUtilityPage } from "./mainAppLocation";

describe("isSidebarUtilityPage", () => {
  it("treats /shortcut as a utility page", () => {
    expect(isSidebarUtilityPage("/shortcut")).toBe(true);
    expect(isSidebarUtilityPage("/shortcut/")).toBe(true);
  });
});
