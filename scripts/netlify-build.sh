#!/usr/bin/env bash
# Netlify build for the SmartCase pilot. The learner application is copied to
# public/app for the CDN, and the API function is bundled here into one self
# contained module, so that Netlify need not resolve pnpm workspace packages.
# Runtime defaults for the function (TLS to Supabase, one connection per
# instance, production mode) are set in the bundle banner, because variables
# in netlify.toml apply to the build only.
set -euo pipefail
pnpm install --frozen-lockfile
pnpm --filter @smartcase/web build
rm -rf public netlify/built
mkdir -p public netlify/built
cp -r apps/web/dist public/app
npx -y esbuild@0.24.0 netlify/functions/api.mts \
  --bundle --platform=node --format=esm --target=node22 \
  --external:pg-native \
  --banner:js="import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url); process.env.DATABASE_SSL ??= '1'; process.env.DB_POOL_MAX ??= '1'; process.env.NODE_ENV ??= 'production';" \
  --outfile=netlify/built/api.mjs
echo "SmartCase build complete."
