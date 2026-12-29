let frame: Promise<HTMLIFrameElement> | null = null;

const openFrame = () =>
  new Promise<HTMLIFrameElement>((resolve) => {
    const element = document.createElement("iframe");
    element.hidden = true;
    element.dataset.shortcutFetch = "";
    // An empty frame does not work: Electron counts its requests as the page's own.
    element.srcdoc = "<!doctype html><title>Shortcut</title>";
    element.addEventListener("load", () => resolve(element), { once: true });
    document.body.append(element);
  });

/**
 * The desktop app drops the Origin header from the page's own requests, and Shortcut then sends
 * no cross-origin permission. Requests from a loaded frame keep the header.
 */
export const shortcutFetch = async (input: string, init?: RequestInit): Promise<Response> => {
  frame ??= openFrame();
  const view = (await frame).contentWindow as (Window & typeof globalThis) | null;
  if (view) return view.fetch(input, init);
  frame = null;
  return shortcutFetch(input, init);
};
