# Windows CMake 生成器选择

## 背景

Windows runtime host、预装入口 shim 和 native-search 的 MSVC 构建原先固定使用 `Visual Studio 17 2022`。仅安装 Visual Studio 2026 的环境能够执行相同 C++ 编译，但旧脚本无法选择对应生成器。

## 规则

- 生成器选择的唯一公开入口为 `ZCODE_WINDOWS_CMAKE_GENERATOR`。
- 未设置该变量时继续使用 `Visual Studio 17 2022`，保持现有 CI 和 VS 2022 环境行为。
- 已安装较新 Visual Studio 的环境可以显式设置 `ZCODE_WINDOWS_CMAKE_GENERATOR="Visual Studio 18 2026"`，无需再安装旧版本。
- `CMAKE` 仍只负责指定 CMake 可执行文件；`ZCODE_TARGET_ARCH` 仍只负责目标架构。三者不得互相推导或覆盖。
- 非 Windows 的交叉编译分支保持原编译器和参数，不读取该变量。
- 生成器名称是否有效由实际 CMake 校验。配置失败必须原样失败，不能回退到另一个 Visual Studio 版本，避免在错误的工具链上生成产物。

## 状态所有者

`scripts/windows-cmake-generator.mjs` 是生成器字符串的唯一解析点。三个调用方只负责传递该值：

- `scripts/build-windows-runtime-host.mjs`
- `packages/desktop/scripts/build-windows-preinstalled-entry-shim.mjs`
- `scripts/native-search-tools-windows.mjs`

## 验收

1. 工程测试继续断言默认值为 `Visual Studio 17 2022`。
2. 工程测试断言覆盖值为 `Visual Studio 18 2026`，x64/ARM64 架构参数保持不变。
3. 在仅安装 VS 2026 的 Windows x64 环境中，使用该覆盖值完成 runtime host 和预装入口 shim 的配置、编译及 PE 架构校验。
4. `cpu-features` 与 `ssh2` 使用支持 VS 2026 的 node-gyp 版本完成原生绑定构建。
