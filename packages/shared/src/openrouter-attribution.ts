export const OPENROUTER_ATTRIBUTION_HEADERS = {
  // 修复原因：OpenRouter 归因标题由 docs/superpowers/specs/2026-06-25-openrouter-attribution-headers.md 固定为 ZCode，
  // 是与上游网关之间的归因标识，不随品牌改名；品牌替换曾把它改成 ZCode-Modefied，两个按规格断言的测试因此失败。
  "X-OpenRouter-Title": "ZCode",
  "X-OpenRouter-Categories": "programming-app",
} as const;

export function isOpenRouterBaseUrl(baseUrl: string | undefined): boolean {
  const trimmed = baseUrl?.trim();
  if (!trimmed) {
    return false;
  }
  try {
    const url = new URL(trimmed);
    const hostname = url.hostname.toLowerCase();
    return (
      url.protocol === "https:" &&
      (hostname === "openrouter.ai" || hostname.endsWith(".openrouter.ai"))
    );
  } catch {
    return false;
  }
}

export function withOpenRouterAttributionHeaders(
  headers: Record<string, string>,
  baseUrl: string | undefined,
): Record<string, string> {
  if (!isOpenRouterBaseUrl(baseUrl)) {
    return headers;
  }
  return {
    ...headers,
    ...OPENROUTER_ATTRIBUTION_HEADERS,
  };
}
