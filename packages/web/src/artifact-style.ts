// Per-artifact visual style persistence in localStorage (pure frontend; Spec is untouched).

import { type ArtifactStyle, isArtifactStyle } from "@fluxvita/saveslot-ui/chart-theme";

export const ARTIFACT_STYLE_STORAGE_KEY = "saveslot.web.artifactStyle.v1";

export interface StorageReader {
  getItem(key: string): string | null;
}

export interface StorageReadWriter extends StorageReader {
  setItem(key: string, value: string): void;
}

function defaultStorage(): StorageReadWriter | undefined {
  const g = globalThis as { readonly localStorage?: StorageReadWriter };
  return g.localStorage;
}

function readMap(storage: StorageReader | undefined): Record<string, ArtifactStyle> {
  const out: Record<string, ArtifactStyle> = Object.create(null);
  if (storage === undefined) return out;
  try {
    const raw = storage.getItem(ARTIFACT_STYLE_STORAGE_KEY);
    if (raw === null || raw === "") return out;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return out;
    for (const [key, val] of Object.entries(parsed)) {
      if (key !== "" && isArtifactStyle(val) && val !== "default") {
        out[key] = val;
      }
    }
  } catch {
    // Ignore storage or JSON errors and fall back to default.
  }
  return out;
}

export function loadArtifactStyle(
  artifactId: string,
  storage: StorageReader | undefined = defaultStorage(),
): ArtifactStyle {
  if (artifactId === "") return "default";
  const map = readMap(storage);
  return Object.hasOwn(map, artifactId) ? (map[artifactId] ?? "default") : "default";
}

export function saveArtifactStyle(
  artifactId: string,
  style: ArtifactStyle,
  storage: StorageReadWriter | undefined = defaultStorage(),
): void {
  if (artifactId === "" || storage === undefined) return;
  const map = readMap(storage);
  if (style === "default") {
    delete map[artifactId];
  } else {
    map[artifactId] = style;
  }
  try {
    storage.setItem(ARTIFACT_STYLE_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore quota or storage restriction errors.
  }
}
