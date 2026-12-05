// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import { sanitizeHtmlBlock, VAULT_SRC_ATTRIBUTE } from "@/lib/editor/htmlSanitize";

function render(source: string): HTMLDivElement {
  const host = document.createElement("div");
  host.appendChild(sanitizeHtmlBlock(source));
  return host;
}

describe("sanitizeHtmlBlock", () => {
  it("keeps the markup a README uses", () => {
    const host = render('<div align="center"><img src="https://example.com/a.png" alt="A" width="160"><br><kbd>Ctrl</kbd><sup>1</sup></div>');

    const div = host.querySelector("div")!;
    const image = host.querySelector("img")!;

    expect(div.getAttribute("align")).toBe("center");
    expect(image.getAttribute("src")).toBe("https://example.com/a.png");
    expect(image.getAttribute("width")).toBe("160");
    expect(host.querySelector("kbd")?.textContent).toBe("Ctrl");
    expect(host.querySelector("sup")).not.toBeNull();
  });

  it("drops scripts, handlers and javascript: URLs", () => {
    const host = render(
      '<script>alert(1)</script><img src="x.png" onerror="alert(1)"><a href="javascript:alert(1)" onclick="alert(1)">link</a>'
    );

    expect(host.querySelector("script")).toBeNull();
    expect(host.innerHTML).not.toMatch(/onerror|onclick|javascript:/i);
    expect(host.querySelector("a")?.textContent).toBe("link");
  });

  it.each(["iframe", "object", "embed", "style", "form", "button", "link", "meta", "base"])("drops <%s>", (tag) => {
    const host = render(`<div>keep</div><${tag} src="https://example.com" href="https://example.com">x</${tag}>`);

    expect(host.querySelector(tag)).toBeNull();
    expect(host.querySelector("div")?.textContent).toBe("keep");
  });

  it("drops ids, classes and link targets", () => {
    const host = render('<p id="app" class="fixed inset-0">x</p><a href="https://example.com" target="_blank">y</a>');

    expect(host.querySelector("p")?.hasAttribute("id")).toBe(false);
    expect(host.querySelector("p")?.hasAttribute("class")).toBe(false);
    expect(host.querySelector("a")?.hasAttribute("target")).toBe(false);
  });

  it("parks a relative image path for the vault and keeps absolute ones", () => {
    const host = render('<img src="images/logo.png"><img src="data:image/png;base64,AAAA"><img src="https://example.com/b.png">');
    const [relative, data, remote] = [...host.querySelectorAll("img")];

    expect(relative.hasAttribute("src")).toBe(false);
    expect(relative.getAttribute(VAULT_SRC_ATTRIBUTE)).toBe("images/logo.png");
    expect(data.getAttribute("src")).toMatch(/^data:/);
    expect(remote.getAttribute("src")).toBe("https://example.com/b.png");
    expect(relative.getAttribute("draggable")).toBe("false");
  });

  it("keeps a link's raw href for the editor's click handler", () => {
    const host = render('<a href="../other note.md">note</a>');

    expect(host.querySelector("a")?.getAttribute("href")).toBe("../other note.md");
  });

  it("drops players", () => {
    const host = render('<video src="https://example.com/a.mp4" controls><track src="a.vtt"></video><audio src="a.mp3"></audio><p>keep</p>');

    expect(host.querySelector("video, audio, track")).toBeNull();
    expect(host.querySelector("p")?.textContent).toBe("keep");
  });

  it("drops a source set with any relative candidate", () => {
    const host = render(
      '<picture><source srcset="https://example.com/a.png 1x, images/a@2x.png 2x"><source srcset="https://example.com/b.png 1x, https://example.com/b@2x.png 2x"><img src="https://example.com/c.png"></picture>'
    );
    const [mixed, remote] = [...host.querySelectorAll("source")];

    expect(mixed.hasAttribute("srcset")).toBe(false);
    expect(remote.getAttribute("srcset")).toBe("https://example.com/b.png 1x, https://example.com/b@2x.png 2x");
  });
});
