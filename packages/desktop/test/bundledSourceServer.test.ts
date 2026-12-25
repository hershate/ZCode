import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  BUNDLED_SOURCE_SERVER_TARGETS,
  SOURCE_SERVER_BUNDLED_RESOURCE_DIR,
  SOURCE_SERVER_RELEASE_DESCRIPTOR_FILE_NAME,
  assertBundledSourceServerRelease,
  createBundledSourceServerExtraResources,
  resolveBundledSourceServerReleaseDir,
  resolveSourceServerReleaseDir,
  shouldBundleSourceServer,
} from "../scripts/bundled-source-server.mjs";

const roots: string[] = [];

interface ArchiveFixture {
  target: string;
  bytes: Buffer;
  /** 为 false 时 descriptor 列出该目标，但不写 archive 文件。 */
  writeFile?: boolean;
  /** 覆盖 descriptor 中记录的值，用于构造不一致的夹具。 */
  sizeBytes?: number;
  sha256?: string;
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { force: true, recursive: true })));
});

async function makeRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "zcode-bundled-source-server-"));
  roots.push(root);
  return root;
}

/** 写出一份 release 目录；未提供覆写值时 descriptor 与 archive 保持一致。 */
async function createReleaseDir(
  root: string,
  options: { version?: string; archives?: ArchiveFixture[] } = {},
) {
  const version = options.version ?? "4.2.0";
  const archives = options.archives ?? [
    { target: "linux-x64", bytes: Buffer.from("source server linux-x64 archive") },
  ];
  const releaseDir = join(root, "source-server", version);
  await mkdir(releaseDir, { recursive: true });
  for (const archive of archives) {
    if (archive.writeFile === false) continue;
    await writeFile(join(releaseDir, `zcode-server-${archive.target}.tar.gz`), archive.bytes);
  }
  const descriptor = {
    schemaVersion: 1,
    version,
    archives: archives.map((archive) => ({
      target: archive.target,
      version,
      fileName: `zcode-server-${archive.target}.tar.gz`,
      sha256: archive.sha256 ?? createHash("sha256").update(archive.bytes).digest("hex"),
      sizeBytes: archive.sizeBytes ?? archive.bytes.byteLength,
      urls: [`zcode-server-${archive.target}.tar.gz`],
    })),
  };
  await writeFile(
    join(releaseDir, SOURCE_SERVER_RELEASE_DESCRIPTOR_FILE_NAME),
    `${JSON.stringify(descriptor, null, 2)}\n`,
    "utf8",
  );
  return { releaseDir, descriptor };
}

describe("shouldBundleSourceServer", () => {
  it("defaults to bundling only for production builds", () => {
    expect(shouldBundleSourceServer({}, "production")).toBe(true);
    expect(shouldBundleSourceServer({ ZCODE_ENV: "production" }, "production")).toBe(true);
    expect(shouldBundleSourceServer({}, "test")).toBe(false);
  });

  it("honors the explicit switch in both directions", () => {
    expect(shouldBundleSourceServer({ ZCODE_BUNDLE_SOURCE_SERVER: "0" }, "production")).toBe(false);
    expect(shouldBundleSourceServer({ ZCODE_BUNDLE_SOURCE_SERVER: " 1 " }, "test")).toBe(true);
  });

  it("rejects unknown switch values", () => {
    expect(() =>
      shouldBundleSourceServer({ ZCODE_BUNDLE_SOURCE_SERVER: "yes" }, "production"),
    ).toThrow(/Invalid ZCODE_BUNDLE_SOURCE_SERVER/);
  });
});

describe("bundled Source Server release paths", () => {
  it("bundles only linux-x64", () => {
    expect([...BUNDLED_SOURCE_SERVER_TARGETS]).toEqual(["linux-x64"]);
  });

  // 断言使用当前盘符上的绝对路径：Windows 下 resolve 会把 "/x" 解析到当前盘根，POSIX 风格的夹具不成立。
  it("derives the packaged directory and the staging directory", async () => {
    const root = await makeRoot();
    expect(SOURCE_SERVER_BUNDLED_RESOURCE_DIR).toBe("source-server");
    const resources = join(root, "resources");
    expect(resolveBundledSourceServerReleaseDir(resources, "4.2.0")).toBe(
      join(resources, "source-server", "4.2.0"),
    );
    const desktop = join(root, "packages", "desktop");
    expect(resolveSourceServerReleaseDir(desktop, "4.2.0")).toBe(
      join(desktop, "mock-cdn", "releases", "4.2.0"),
    );
  });

  it("maps the descriptor first and then each archive into resources", async () => {
    const desktopRoot = join(await makeRoot(), "packages", "desktop");
    const version = "4.2.0";
    expect(
      createBundledSourceServerExtraResources({ desktopRoot, version, targets: ["linux-x64"] }),
    ).toEqual([
      {
        from: join(desktopRoot, "mock-cdn", "releases", version, "source-server-release.json"),
        to: `source-server/${version}/source-server-release.json`,
      },
      {
        from: join(desktopRoot, "mock-cdn", "releases", version, "zcode-server-linux-x64.tar.gz"),
        to: `source-server/${version}/zcode-server-linux-x64.tar.gz`,
      },
    ]);
  });
});

describe("assertBundledSourceServerRelease", () => {
  it("returns the descriptor when every bundled target matches", async () => {
    const root = await makeRoot();
    const { releaseDir, descriptor } = await createReleaseDir(root);
    await expect(
      assertBundledSourceServerRelease(releaseDir, { version: "4.2.0", targets: ["linux-x64"] }),
    ).resolves.toEqual(descriptor);
  });

  it("fails when the descriptor is missing", async () => {
    const root = await makeRoot();
    const releaseDir = join(root, "absent");
    await expect(
      assertBundledSourceServerRelease(releaseDir, { version: "4.2.0", targets: ["linux-x64"] }),
    ).rejects.toThrow(/Bundled Source Server release is missing/);
  });

  it("fails when the descriptor version differs from the build", async () => {
    const root = await makeRoot();
    const { releaseDir } = await createReleaseDir(root, { version: "4.1.9" });
    await expect(
      assertBundledSourceServerRelease(releaseDir, { version: "4.2.0", targets: ["linux-x64"] }),
    ).rejects.toThrow(/version mismatch/);
  });

  it("fails naming the target that the descriptor does not list", async () => {
    const root = await makeRoot();
    const { releaseDir } = await createReleaseDir(root);
    await expect(
      assertBundledSourceServerRelease(releaseDir, {
        version: "4.2.0",
        targets: ["linux-x64", "darwin-arm64"],
      }),
    ).rejects.toThrow(/missing target: darwin-arm64/);
  });

  it("fails when a listed archive is not on disk", async () => {
    const root = await makeRoot();
    const { releaseDir } = await createReleaseDir(root, {
      archives: [{ target: "linux-x64", bytes: Buffer.from("archive"), writeFile: false }],
    });
    await expect(
      assertBundledSourceServerRelease(releaseDir, { version: "4.2.0", targets: ["linux-x64"] }),
    ).rejects.toThrow(/archive is missing/);
  });

  it("fails when the recorded size differs", async () => {
    const root = await makeRoot();
    const { releaseDir } = await createReleaseDir(root, {
      archives: [{ target: "linux-x64", bytes: Buffer.from("archive"), sizeBytes: 1 }],
    });
    await expect(
      assertBundledSourceServerRelease(releaseDir, { version: "4.2.0", targets: ["linux-x64"] }),
    ).rejects.toThrow(/size mismatch/);
  });

  it("fails when the recorded SHA-256 differs", async () => {
    const root = await makeRoot();
    const { releaseDir } = await createReleaseDir(root, {
      archives: [{ target: "linux-x64", bytes: Buffer.from("archive"), sha256: "0".repeat(64) }],
    });
    await expect(
      assertBundledSourceServerRelease(releaseDir, { version: "4.2.0", targets: ["linux-x64"] }),
    ).rejects.toThrow(/SHA-256 mismatch/);
  });
});
