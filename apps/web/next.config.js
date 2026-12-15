// Workspace packages ship raw TypeScript via `main: ./src/index.ts`.
// Next 12 doesn't transpile node_modules by default, so imports of
// @backspace/* hit webpack as untyped TS and fail to parse. Next 13.1
// added `transpilePackages` natively; for 12 we need this shim.
//
// The CDP + wagmi stack ships ES2025 syntax (import attributes,
// top-level await, etc.) that Next 12's webpack 5 can't parse raw;
// running them through SWC via this transpile pass downlevels them.
// @base-org/account is the worst offender — wagmi/connectors pulls it
// in transitively for Coinbase's Base Account connector even though
// we don't use it directly.
const withTM = require('next-transpile-modules')([
  '@backspace/auth',
  '@backspace/db',
  '@backspace/markets',
  '@backspace/shared',
  '@backspace/usernames',
  '@coinbase/cdp-core',
  '@coinbase/cdp-hooks',
  '@coinbase/cdp-react',
  '@coinbase/cdp-wagmi',
  '@base-org/account',
]);

/** @type {import('next').NextConfig} */
module.exports = withTM({
  reactStrictMode: true,

  // Next 12's verifyTypeScriptSetup tries to require.resolve(
  // '@types/react/index.d.ts'), which modern @types/react (17.0.83+)
  // blocks via its `exports` field. The check fails with "do not have
  // the required package(s) installed" even when @types/react is fully
  // present. Type safety is enforced by `tsc --noEmit` separately;
  // skip Next's own pre-build check.
  typescript: { ignoreBuildErrors: true },

  // Next 12.1.4's static-image-import handling probes image dimensions
  // through `squoosh`, which loads its WASM via fetch(barePath). Node
  // 18+ undici rejects non-URL fetch targets and the build dies with
  // "TypeError: Failed to parse URL from .../mozjpeg_node_dec.wasm".
  // Switching imports to plain URL strings sidesteps squoosh entirely.
  // Call sites read these as src URLs already; no StaticImageData
  // shape was being used meaningfully.
  images: { disableStaticImages: true },

  webpack: (config, options) => {
    config.module.rules.push({
      test: /\.(ogg|mp3|wav|mpe?g)$/i,
      use: [
        {
          loader: 'file-loader',
          options: { name: '[name]-[hash].[ext]' },
        },
      ],
    });
    config.module.rules.push({
      test: /\.svg$/,
      use: ['@svgr/webpack'],
    });
    // disableStaticImages removes Next's built-in image asset rule, so
    // raster image imports need an explicit loader. Webpack 5
    // asset/resource emits the file and exports its public URL string.
    config.module.rules.push({
      test: /\.(png|jpe?g|gif|webp|avif|ico)$/i,
      type: 'asset/resource',
    });
    if (!options.isServer) {
      config.resolve.fallback.fs = false;
    }
    // wagmi/connectors v2 barrels the baseAccount connector, which
    // imports @base-org/account v2.x. That package ships ES2025
    // import-attribute syntax (`import x from '...' with { type: 'json' }`)
    // that Next 12's webpack 5 can't parse and that next-transpile-
    // modules can't intercept (wagmi resolves a peer-deps-specific
    // pnpm copy distinct from our direct dep). We don't use Base
    // Account — only Coinbase Wallet / MetaMask / WalletConnect —
    // so aliasing @base-org/account to false makes webpack stub it
    // to an empty module. wagmi's barrel re-exports the now-broken
    // baseAccount connector but tree-shaking drops it as long as
    // no call site imports it.
    config.resolve.alias = {
      ...(config.resolve.alias || {}),
      '@base-org/account': false,
      '@base-org/account/dist/index.js': false,
    };
    return config;
  },
});
