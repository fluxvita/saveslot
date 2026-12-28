// Unit tests for per-artifact visual style persistence in localStorage.

import { describe, expect, it } from "vitest";
import {
  ARTIFACT_STYLE_STORAGE_KEY,
  loadArtifactStyle,
  saveArtifactStyle,
} from "./artifact-style.ts";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    dump: () => Object.fromEntries(data.entries()),
  };
}

describe("artifact style persistence", () => {
  it("defaults to default when unset, malformed, or unknown", () => {
    const empty = memoryStorage();
    expect(loadArtifactStyle("ar_1", empty)).toBe("default");
    expect(loadArtifactStyle("", empty)).toBe("default");

    const malformed = memoryStorage({ [ARTIFACT_STYLE_STORAGE_KEY]: "{not-json" });
    expect(loadArtifactStyle("ar_1", malformed)).toBe("default");

    const wrongValues = memoryStorage({
      [ARTIFACT_STYLE_STORAGE_KEY]: JSON.stringify({ ar_1: "dark", ar_2: 123, ar_3: "montra" }),
    });
    expect(loadArtifactStyle("ar_1", wrongValues)).toBe("default");
    expect(loadArtifactStyle("ar_2", wrongValues)).toBe("default");
    expect(loadArtifactStyle("ar_3", wrongValues)).toBe("montra");
  });

  it("persists styles independently per artifact and prunes entries reset to default", () => {
    const store = memoryStorage();
    saveArtifactStyle("ar_alpha", "montra", store);
    saveArtifactStyle("ar_beta", "brutalist", store);
    saveArtifactStyle("ar_stub", "stub", store);

    expect(loadArtifactStyle("ar_alpha", store)).toBe("montra");
    expect(loadArtifactStyle("ar_beta", store)).toBe("brutalist");
    expect(loadArtifactStyle("ar_stub", store)).toBe("stub");
    expect(loadArtifactStyle("ar_gamma", store)).toBe("default");

    saveArtifactStyle("ar_alpha", "default", store);
    expect(loadArtifactStyle("ar_alpha", store)).toBe("default");
    expect(loadArtifactStyle("ar_beta", store)).toBe("brutalist");
    expect(JSON.parse(store.dump()[ARTIFACT_STYLE_STORAGE_KEY] ?? "{}")).toEqual({
      ar_beta: "brutalist",
      ar_stub: "stub",
    });
  });

  it("ignores storage errors gracefully", () => {
    const throwing = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("quota");
      },
    };
    expect(loadArtifactStyle("ar_1", throwing)).toBe("default");
    expect(() => saveArtifactStyle("ar_1", "brutalist", throwing)).not.toThrow();
  });
});
