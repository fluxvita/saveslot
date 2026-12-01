// The lock's addon has prebuilds for glibc only. Where it cannot load (musl), lock.ts is still
// imported, so a command that takes no lock runs; taking a lock is what fails: with
// `platform_unsupported` when the addon has no prebuild for this platform, as it failed otherwise.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "saveslot-lock-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** lock.ts, fresh, with an addon whose loading throws `error`. */
async function lockWhereLoading(error: Error) {
  vi.doMock("fs-native-extensions", () => ({
    get default() {
      throw error;
    },
  }));
  return import("./lock.ts");
}

beforeEach(() => {
  vi.resetModules();
});

describe("osFileLock where its addon cannot load", () => {
  const noPrebuild = Object.assign(new Error("Cannot find addon '.'"), { code: "ADDON_NOT_FOUND" });

  it("lock.ts is imported without loading it", async () => {
    const { osFileLock } = await lockWhereLoading(noPrebuild);
    expect(osFileLock.name).toBe("os-file-lock");
  });

  it("no prebuild for this platform: platform_unsupported, naming the platform and what is needed", async () => {
    const { osFileLock, checkLockAvailable } = await lockWhereLoading(noPrebuild);
    for (const taking of [() => osFileLock.acquire(dir), checkLockAvailable]) {
      const e = await taking().then(
        () => undefined,
        (x: unknown) => x,
      );
      expect(e).toMatchObject({
        name: "PgliteStoreError",
        code: "platform_unsupported",
        cause: noPrebuild,
      });
      expect((e as Error).message).toBe(
        `the local storage's lock cannot be taken on ${process.platform}-${process.arch}: it needs macOS, or Linux with glibc`,
      );
    }
  });

  it("another failure to load: as it was, not said to be the platform's", async () => {
    const other = Object.assign(new Error("bad ELF header"), { code: "ERR_DLOPEN_FAILED" });
    const { osFileLock } = await lockWhereLoading(other);
    await expect(osFileLock.acquire(dir)).rejects.toBe(other);
  });
});
