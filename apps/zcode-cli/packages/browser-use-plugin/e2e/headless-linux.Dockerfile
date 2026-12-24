FROM node:26.15.1-bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends chromium ca-certificates \
    && rm -rf /var/lib/apt/lists/*
# Node 25 起官方镜像不再自带 corepack，pnpm 改为 npm 全局安装。
RUN npm install --global pnpm@12.30.1

WORKDIR /workspace
COPY --chown=node:node . .
USER node

RUN pnpm install --frozen-lockfile --filter @zcode/browser-use-plugin...
RUN pnpm --dir apps/zcode-cli --filter @zcode/browser-use-plugin... build

ENV DISPLAY=""
ENV ZCODE_HEADLESS_BROWSER_E2E_EXECUTABLE=/usr/bin/chromium
ENV ZCODE_HEADLESS_BROWSER_E2E_REQUIRED=1

CMD ["pnpm", "--dir", "apps/zcode-cli", "--filter", "@zcode/browser-use-plugin", "exec", "vitest", "run", "test/headless-browser.e2e.test.ts"]
