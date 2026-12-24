import assert from "node:assert/strict";
import { test } from "node:test";

import {
  assertInstalledLockfileSnapshot,
  createInstallablePackageFilter,
  productionPackages,
  readLockfilePlatformConstraints,
  readLockfileProductionPackages,
} from "../third-party-npm.mjs";

const LOCKFILE = `lockfileVersion: '9.0'

importers:

  .:
    dependencies:
      sharp:
        specifier: ^0.34.0
        version: 0.34.5

packages:

  '@emnapi/runtime@1.9.2':
    resolution: {integrity: sha512-a}

  '@img/sharp-linux-s390x@0.34.5':
    resolution: {integrity: sha512-b}
    cpu: [s390x]
    os: [linux]
    libc: [glibc]

  '@img/sharp-linuxmusl-x64@0.34.5':
    resolution: {integrity: sha512-c}
    cpu: [x64]
    os: [linux]
    libc: [musl]

  '@img/sharp-wasm32@0.34.5':
    resolution: {integrity: sha512-d}
    cpu: [wasm32]

  fsevents@2.3.3:
    resolution: {integrity: sha512-e}
    os: [darwin]

  not-windows@1.0.0:
    resolution: {integrity: sha512-f}
    os: ['!win32']

snapshots:

  '@img/sharp-wasm32@0.34.5':
    dependencies:
      '@emnapi/runtime': 1.9.2
    cpu: [arm]
`;

const TARGETS = { os: ["darwin", "linux", "win32"], cpu: ["arm64", "x64"], libc: null };

test("安装快照与根 lockfile 内容一致即通过，换行风格差异不算漂移", () => {
  assert.doesNotThrow(() => assertInstalledLockfileSnapshot("same", "same"));
  // 评审 CR-03 回归：Windows autocrlf 工作区根 lockfile 为 CRLF、安装快照为 LF，
  // 依赖图一致时必须通过。
  assert.doesNotThrow(() => assertInstalledLockfileSnapshot("a\r\nb\r\n", "a\nb\n"));
  // 真实内容差异（含归一化后仍不同）仍然严格失败。
  assert.throws(
    () => assertInstalledLockfileSnapshot("current\r\n", "stale\n"),
    /pnpm install --frozen-lockfile/,
  );
});

test("pnpm 12 的引导文档与补丁序列化差异不算漂移，项目依赖变化仍然失败", () => {
  const boot = [
    "---",
    "lockfileVersion: '9.0'",
    "",
    "importers:",
    "",
    "  .:",
    "    packageManagerDependencies:",
    "      pnpm:",
    "        specifier: 12.30.1",
    "        version: 12.30.1",
    "",
    "packages:",
    "",
    "  '@pnpm/exe.win32-x64@12.30.1':",
    "    resolution: {integrity: sha512-pm}",
    "    cpu: [x64]",
    "    os: [win32]",
    "",
    "snapshots:",
    "",
    "  '@pnpm/exe.win32-x64@12.30.1': {}",
    "",
    "---",
    "",
  ].join("\n");
  const root = `${boot}lockfileVersion: '9.0'

patchedDependencies:
  'vitest@4.1.7':
    hash: 11fd
    path: patches/vitest@4.1.7.patch

packages:

  vitest@4.1.7:
    resolution: {integrity: sha512-v}
`;
  const installed = `lockfileVersion: '9.0'

patchedDependencies:
  'vitest@4.1.7': 11fd

packages:

  vitest@4.1.7:
    resolution: {integrity: sha512-v}
`;
  assert.doesNotThrow(() => assertInstalledLockfileSnapshot(root, installed));
  assert.throws(
    () => assertInstalledLockfileSnapshot(root, installed.replace("sha512-v", "sha512-w")),
    /pnpm install --frozen-lockfile/,
  );
});

test("锁文件闭包补齐被 --prod 剪掉的包，并跳过 workspace、link 与不支持的平台", () => {
  const lockfile = `---
lockfileVersion: '9.0'

packages:

  '@pnpm/exe.win32-x64@12.30.1':
    resolution: {integrity: sha512-pm}

snapshots:

  '@pnpm/exe.win32-x64@12.30.1': {}

---
lockfileVersion: '9.0'

importers:

  .:
    dependencies:
      '@zcode/shared':
        specifier: workspace:*
        version: link:../shared
      local-ui:
        specifier: workspace:*
        version: link:../ui
      linked-tool:
        specifier: file:tools/x
        version: link:../tools/x
      sdk:
        specifier: ^1.0.0
        version: 1.0.0(patch_hash=abc)(peer@2.0.0)
    devDependencies:
      dev-only:
        specifier: ^1.0.0
        version: 1.0.0
      electron:
        specifier: 44.7.0
        version: 44.7.0

packages:

  'sdk@1.0.0(peer@2.0.0)':
    resolution: {integrity: sha512-a}

  'electron@44.7.0':
    resolution: {integrity: sha512-b}

  'peer@2.0.0':
    resolution: {integrity: sha512-c}

  'helper@3.0.0':
    resolution: {integrity: sha512-d}
    cpu: [s390x]
    os: [linux]

  'helper-child@1.0.0':
    resolution: {integrity: sha512-e}

  'dev-only@1.0.0':
    resolution: {integrity: sha512-f}

snapshots:

  'sdk@1.0.0(patch_hash=abc)(peer@2.0.0)':
    dependencies:
      peer: 2.0.0
      helper: 3.0.0
    optionalDependencies:
      electron: 44.7.0

  'peer@2.0.0': {}

  'electron@44.7.0': {}

  'helper@3.0.0':
    dependencies:
      helper-child: 1.0.0
`;
  const installable = createInstallablePackageFilter(
    readLockfilePlatformConstraints(lockfile),
    TARGETS,
  );
  const required = readLockfileProductionPackages(lockfile, new Set(["local-ui"]), installable);
  assert.deepEqual(
    [...required.values()].sort((a, b) => a.name.localeCompare(b.name, "en")),
    [
      { name: "electron", version: "44.7.0" },
      { name: "peer", version: "2.0.0" },
      { name: "sdk", version: "1.0.0" },
    ],
  );
  assert.throws(
    () =>
      readLockfileProductionPackages(
        lockfile.replace("\n  'peer@2.0.0': {}\n", "\n"),
        new Set(["local-ui"]),
        installable,
      ),
    /Missing lockfile snapshot: peer@2\.0\.0/,
  );
});

test("只读取 packages 段的 os/cpu/libc 约束，snapshots 段不参与", () => {
  const constraints = readLockfilePlatformConstraints(LOCKFILE);
  assert.deepEqual(constraints.get("@img/sharp-linux-s390x@0.34.5"), {
    cpu: ["s390x"],
    os: ["linux"],
    libc: ["glibc"],
  });
  assert.deepEqual(constraints.get("@img/sharp-wasm32@0.34.5"), { cpu: ["wasm32"] });
  assert.deepEqual(constraints.get("fsevents@2.3.3"), { os: ["darwin"] });
  assert.deepEqual(constraints.get("not-windows@1.0.0"), { os: ["!win32"] });
  assert.equal(constraints.has("@emnapi/runtime@1.9.2"), false);
  // pnpm 12 在根 lockfile 前追加引导文档后，项目文档的平台约束仍然被读取。
  const boot =
    "---\nlockfileVersion: '9.0'\n\npackages:\n\n  '@pnpm/exe.win32-x64@12.30.1':\n    cpu: [x64]\n    os: [win32]\n\nsnapshots:\n\n  '@pnpm/exe.win32-x64@12.30.1': {}\n\n---\n";
  assert.deepEqual(
    readLockfilePlatformConstraints(boot + LOCKFILE).get("@img/sharp-linux-s390x@0.34.5"),
    {
      cpu: ["s390x"],
      os: ["linux"],
      libc: ["glibc"],
    },
  );
});

test("与 pnpm 可安装规则一致：非目标 cpu/os 排除，libc 只在宿主 libc 已知时参与", () => {
  const constraints = readLockfilePlatformConstraints(LOCKFILE);
  const installable = createInstallablePackageFilter(constraints, TARGETS);
  assert.equal(installable("@img/sharp-linux-s390x", "0.34.5"), false);
  assert.equal(installable("@img/sharp-wasm32", "0.34.5"), false);
  assert.equal(installable("fsevents", "2.3.3"), true);
  // pnpm 的否定项语义：目标平台里只要有一个被否定，整个包就不安装。
  assert.equal(installable("not-windows", "1.0.0"), false);
  assert.equal(installable("@img/sharp-linuxmusl-x64", "0.34.5"), true);
  assert.equal(installable("@emnapi/runtime", "1.9.2"), true);

  const glibcHost = createInstallablePackageFilter(constraints, { ...TARGETS, libc: ["glibc"] });
  assert.equal(glibcHost("@img/sharp-linuxmusl-x64", "0.34.5"), false);

  const darwinOnly = createInstallablePackageFilter(constraints, { ...TARGETS, os: ["darwin"] });
  assert.equal(darwinOnly("not-windows", "1.0.0"), true);
  assert.equal(darwinOnly("fsevents", "2.3.3"), true);
  const linuxOnly = createInstallablePackageFilter(constraints, { ...TARGETS, os: ["linux"] });
  assert.equal(linuxOnly("fsevents", "2.3.3"), false);
});

test("不可安装的平台包及只经由它引入的依赖不进生产图", () => {
  const constraints = readLockfilePlatformConstraints(LOCKFILE);
  const installable = createInstallablePackageFilter(constraints, TARGETS);
  const wasm = {
    version: "0.34.5",
    dependencies: { "@emnapi/runtime": { version: "1.9.2" } },
  };
  const onlyViaWasm = [
    {
      name: "app",
      dependencies: {
        sharp: {
          version: "0.34.5",
          optionalDependencies: {
            "@img/sharp-wasm32": wasm,
            "@img/sharp-linux-s390x": { version: "0.34.5" },
          },
        },
      },
    },
  ];
  assert.deepEqual([...productionPackages(onlyViaWasm, installable).keys()], ["sharp@0.34.5"]);

  const alsoDirect = [
    { ...onlyViaWasm[0], optionalDependencies: { "@emnapi/runtime": { version: "1.9.2" } } },
  ];
  assert.deepEqual([...productionPackages(alsoDirect, installable).keys()].sort(), [
    "@emnapi/runtime@1.9.2",
    "sharp@0.34.5",
  ]);
});

test("带 peer 或 patch 后缀的版本按基础版本匹配锁文件约束", () => {
  const constraints = readLockfilePlatformConstraints(LOCKFILE);
  const installable = createInstallablePackageFilter(constraints, TARGETS);
  assert.equal(installable("@img/sharp-wasm32", "0.34.5(patch_hash=abc)"), false);
});
