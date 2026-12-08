import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
const source = (name: string) =>
  readFileSync(new URL(name, import.meta.url), "utf8");

describe("Cloud-only cinematic aircraft journey", () => {
  it("uses a detailed self-contained GLB with embedded source textures", () => {
    const bytes = readFileSync(
      new URL("../../../public/flight/c172p-sky.glb", import.meta.url)
    );
    expect(bytes.subarray(0, 4).toString()).toBe("glTF");
    const gltf = JSON.parse(
      bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString()
    );
    expect(bytes.length).toBeLessThan(4_000_000);
    expect(gltf.images).toHaveLength(13);
    expect(
      gltf.images.every(
        (image: any) => !image.uri && image.bufferView !== undefined
      )
    ).toBe(true);
    expect(gltf.buffers.every((buffer: any) => !buffer.uri)).toBe(true);
    const names = gltf.nodes.map((node: any) => node.name);
    expect(names).toContain("Propeller");
    expect(names).toContain("Spinner");
    const triangles = gltf.meshes.reduce(
      (sum: number, mesh: any) =>
        sum +
        mesh.primitives.reduce(
          (n: number, primitive: any) =>
            n + gltf.accessors[primitive.indices].count / 3,
          0
        ),
      0
    );
    expect(triangles).toBeGreaterThan(40_000);
    expect(gltf.asset.copyright).toContain("GPL-2.0");
  });
  it("provides aircraft source distribution and required license notices", () => {
    const credits = source("../../../public/flight/CREDITS.md");
    expect(credits).toContain("c172p-source.zip");
    expect(credits).toContain("C172P-LICENSE.txt");
    expect(credits).toContain("THREE-LICENSE.txt");
    expect(
      readFileSync(
        new URL("../../../public/flight/c172p-source.zip", import.meta.url)
      ).readUInt32LE(0)
    ).toBe(0x04034b50);
  });
  it("retains native scroll, one canvas and a visible idle propeller loop", () => {
    const scene = source("./FlightScene.tsx");
    expect(scene.match(/<canvas\b/g)).toHaveLength(1);
    expect(scene).toContain(
      "if (rotor || smoothing || flyby.active) invalidate()"
    );
    expect(scene).toContain("lastRotorAt = 0");
    expect(scene).toContain("document.hidden");
    expect(scene).toContain("window.cancelAnimationFrame(frame)");
    expect(scene).toContain("frame === null");
    expect(scene).toContain("rotor.rotation.x = rotorAngle");
    expect(scene).toContain("Math.min(0.1");
    expect(scene).not.toContain('addEventListener("wheel"');
    expect(scene).not.toContain("forceContextLoss(");
    expect(scene).toContain(
      "if (instanced.isInstancedMesh) instanced.dispose?.()"
    );
    expect(scene).toContain("light.shadow?.dispose()");
    expect(scene).toContain("oldRenderer.dispose()");
  });
  it("uses lit aircraft and photographic clouds on software, with no ground-world imports or fetches", () => {
    const scene = source("./FlightScene.tsx");
    expect(scene).toContain("renderer.shadowMap.enabled = true");
    expect(scene).toContain("scene.environment = environmentTarget.texture");
    expect(scene).toContain("if (!softwareRenderer)");
    expect(scene).toContain("createFlightCloudSea(");
    expect(scene).toContain("clouds/${name}.webp");
    expect(scene).not.toMatch(/from "\.\/flight(Landscape|Forest|Haze)"/);
    expect(scene).not.toContain("terrain/ground-");
    expect(scene).not.toContain("createFlightForest(");
    expect(scene).not.toContain("flightGroundPose");
    const manifest = JSON.parse(
      source("../../../public/flight/clouds/manifest.json")
    );
    expect(manifest.generated_imagery).toBe(false);
    expect(manifest.sheets).toHaveLength(3);
    expect(
      manifest.sheets.reduce((sum: number, sheet: any) => sum + sheet.bytes, 0)
    ).toBeLessThan(230_000);
    for (const sheet of manifest.sheets) {
      const bytes = readFileSync(
        new URL(`../../../public/flight/clouds/${sheet.file}`, import.meta.url)
      );
      expect(bytes.subarray(0, 4).toString()).toBe("RIFF");
      expect(bytes.subarray(8, 12).toString()).toBe("WEBP");
    }
  });
  it("keeps full-width cloud flight, readable HTML panels and a transparent homepage-only menu", () => {
    const css = source("./flight-journey.css");
    expect(css).toContain(".site-shell.site-shell--flight > .site-header");
    expect(css).toContain("background: transparent");
    expect(css).not.toContain("inset: 0 0 0 42%");
    expect(css).toContain("width: min(46%, 620px)");
    expect(css).toContain('data-camera-cover="true"');
    expect(css).toContain('data-keyboard-reading="true"');
    expect(css).toContain('data-in-view="false"');
    expect(css).toContain("prefers-reduced-motion");
    expect(css).toContain('[data-chapter-state="active"]');
    expect(css).toContain('[data-chapter-state="upcoming"]');
    expect(css).not.toContain("animation-timeline:");
    const hook = source("./useFlightJourney.ts");
    expect(hook).toContain("toolbarIsTopChrome");
    expect(hook).toContain("section.dataset.chapterState");
  });
  it("finishes its camera cover when scroll stops and clears decoration on cancellation or failure", () => {
    const scene = source("./FlightScene.tsx");
    expect(scene).toContain("stepFlyby(");
    expect(scene).toContain("composeFlybyPose(");
    expect(scene).toContain("flybyState = flyby.state");
    expect(scene).toContain("createFlybyState(");
    expect(scene).toContain("const clearCover =");
    expect(scene).toContain('journey?.removeAttribute("data-camera-cover")');
    expect(scene).toContain('if (chapters) chapters.style.opacity = ""');
    expect(scene).toContain('window.removeEventListener("keydown", onKeyDown)');
    expect(scene).toMatch(/keyboardReading\s*\?\s*targetProgress/);
    expect(scene).toContain("flightSceneChapter(targetProgress)");
    expect(scene).toContain("mesh.onAfterRender");
  });
});
