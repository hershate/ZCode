const DEFAULT_WINDOWS_CMAKE_GENERATOR = "Visual Studio 17 2022";

export function resolveWindowsCMakeGenerator(env = process.env) {
  // 旧脚本固定 VS 2022，导致仅有 VS 2026 的环境无法构建；允许显式选择本机生成器，
  // 同时保留原默认值以兼容现有 CI，配置失败后不得回退到另一版本。
  return env.ZCODE_WINDOWS_CMAKE_GENERATOR?.trim() || DEFAULT_WINDOWS_CMAKE_GENERATOR;
}
