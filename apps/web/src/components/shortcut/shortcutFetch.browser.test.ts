import { expect, it, vi } from "vite-plus/test";

import { shortcutFetch } from "./shortcutFetch";

it("sends requests from a frame, because the desktop app drops Origin from the page's own", async () => {
  const own = vi.spyOn(window, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));
  try {
    const signal = AbortSignal.timeout(5000);
    const address = URL.createObjectURL(new Blob(['{"a":1}']));
    const response = await shortcutFetch(address, { signal });
    expect(JSON.parse(await response.text())).toEqual({ a: 1 });
    await shortcutFetch(address);
    expect(own).not.toHaveBeenCalled();
    const frames = document.querySelectorAll<HTMLIFrameElement>("iframe[data-shortcut-fetch]");
    expect(frames).toHaveLength(1);
    expect(frames[0]!.srcdoc).not.toBe("");
    frames[0]!.remove();
    expect((await shortcutFetch(address)).ok).toBe(true);
  } finally {
    own.mockRestore();
  }
});
