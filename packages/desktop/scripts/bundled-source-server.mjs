import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";

/**
 * 生产安装包内置的 Source Server 目标。
 * 改动时同步更新 R3 规格 §5.3、品牌规格与 docs/electron/desktop-bundle.md。
 */
export const BUNDLED_SOURCE_SERVER_TARGETS = Object.freeze(["linux-x64"]);
export const SOURCE_SERVER_RELEASE_DESCRIPTOR_FILE_NAME = "source-server-release.json";
export const SOURCE_SERVER_BUNDLED_RESOURCE_DIR = "source-server";

/**
 * 生产构建默认内置；`ZCODE_BUNDLE_SOURCE_SERVER=0` 关闭，`=1` 强制开启。
 * 测试与 E2E 构建的 environment 为 test，不内置，现有 CDN 夹具行为保持不变。
 */
export function shouldBundleSourceServer(env, environment) {
  const raw = env.ZCODE_BUNDLE_SOURCE_SERVER?.trim().toLowerCase();
  if (raw === "0") return false;
  if (raw === "1") return true;
  if (raw) throw new Error(`Invalid ZCODE_BUNDLE_SOURCE_SERVER: ${raw} (expected 0 or 1)`);
  return environment === "production";
}

/** `prepare:remote-assets` 的发布目录。 */
export function resolveSourceServerReleaseDir(desktopRoot, version) {
  return resolve(desktopRoot, "mock-cdn", "releases", version);
}

/** 安装包内的发行目录；Main 进程通过同名函数读取，保证与打包写入位置同源。 */
export function resolveBundledSourceServerReleaseDir(resourcesDir, version) {
  return resolve(resourcesDir, SOURCE_SERVER_BUNDLED_RESOURCE_DIR, version);
}

/** electron-builder `extraResources` 条目：descriptor 在前，其后是每个目标的 archive。 */
export function createBundledSourceServerExtraResources({ desktopRoot, version, targets }) {
  const releaseDir = resolveSourceServerReleaseDir(desktopRoot, version);
  const fileNames = [
    SOURCE_SERVER_RELEASE_DESCRIPTOR_FILE_NAME,
    ...targets.map((target) => `zcode-server-${target}.tar.gz`),
  ];
  return fileNames.map((fileName) => ({
    from: join(releaseDir, fileName),
    to: `${SOURCE_SERVER_BUNDLED_RESOURCE_DIR}/${version}/${fileName}`,
  }));
}

async function sha256File(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

/**
 * 校验发行目录满足内置合同：descriptor 版本等于构建版本，每个目标都已列出，且 archive 的大小与 SHA-256 一致。
 * electron-builder 会跳过缺失的 `extraResources` 源文件，打包阶段只在 afterPack 调用这里才能发现缺失。
 */
export async function assertBundledSourceServerRelease(releaseDir, { version, targets }) {
  const descriptorPath = join(releaseDir, SOURCE_SERVER_RELEASE_DESCRIPTOR_FILE_NAME);
  let descriptor;
  try {
    descriptor = JSON.parse(await readFile(descriptorPath, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") {
      throw new Error(
        `Bundled Source Server release is missing: ${releaseDir}; build with pnpm bundle:desktop without --skip-prepare, or set ZCODE_BUNDLE_SOURCE_SERVER=0`,
        { cause: error },
      );
    }
    throw new Error(`Bundled Source Server descriptor is unreadable: ${descriptorPath}`, {
      cause: error,
    });
  }
  if (descriptor?.version !== version) {
    throw new Error(
      `Bundled Source Server descriptor version mismatch: expected ${version}, received ${descriptor?.version}`,
    );
  }
  for (const target of targets) {
    const archive = Array.isArray(descriptor.archives)
      ? descriptor.archives.find((item) => item.target === target)
      : undefined;
    if (!archive) throw new Error(`Bundled Source Server descriptor is missing target: ${target}`);
    const archivePath = join(releaseDir, archive.fileName);
    const fileStat = await stat(archivePath).catch(() => null);
    if (!fileStat?.isFile()) {
      throw new Error(`Bundled Source Server archive is missing: ${archivePath}`);
    }
    if (fileStat.size !== archive.sizeBytes) {
      throw new Error(`Bundled Source Server archive size mismatch: ${archivePath}`);
    }
    if ((await sha256File(archivePath)) !== archive.sha256) {
      throw new Error(`Bundled Source Server archive SHA-256 mismatch: ${archivePath}`);
    }
  }
  return descriptor;
}
