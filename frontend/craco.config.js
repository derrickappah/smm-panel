// craco.config.js
const path = require("path");
const { PosthogWebpackPlugin } = require('@posthog/webpack-plugin');
require("dotenv").config();

// Conditionally require bundle analyzer
let BundleAnalyzerPlugin;
try {
  BundleAnalyzerPlugin = require('webpack-bundle-analyzer').BundleAnalyzerPlugin;
} catch (e) {
  // Bundle analyzer not installed, will skip if enabled
  BundleAnalyzerPlugin = null;
}

// Environment variable overrides
const config = {
  disableHotReload: process.env.DISABLE_HOT_RELOAD === "true",
  enableVisualEdits: process.env.REACT_APP_ENABLE_VISUAL_EDITS === "true",
  enableHealthCheck: process.env.ENABLE_HEALTH_CHECK === "true",
  enableBundleAnalyzer: process.env.REACT_APP_ENABLE_BUNDLE_ANALYZER === "true",
};

// Conditionally load visual editing modules only if enabled
let babelMetadataPlugin;
let setupDevServer;

if (config.enableVisualEdits) {
  babelMetadataPlugin = require("./plugins/visual-edits/babel-metadata-plugin");
  setupDevServer = require("./plugins/visual-edits/dev-server-setup");
}

// Conditionally load health check modules only if enabled
let WebpackHealthPlugin;
let setupHealthEndpoints;
let healthPluginInstance;

if (config.enableHealthCheck) {
  WebpackHealthPlugin = require("./plugins/health-check/webpack-health-plugin");
  setupHealthEndpoints = require("./plugins/health-check/health-endpoints");
  healthPluginInstance = new WebpackHealthPlugin();
}

const webpackConfig = {
  jest: {
    configure: {
      moduleNameMapper: {
        '^@/(.*)$': '<rootDir>/src/$1',
      },
    },
  },
  webpack: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
    configure: (webpackConfig) => {
      const isProduction = process.env.NODE_ENV === 'production';
      const posthogSourcemapsEnabled = Boolean(
        process.env.POSTHOG_API_KEY && process.env.POSTHOG_PROJECT_ID
      );
      const posthogVercelRelease = process.env.VERCEL_GIT_REPO_SLUG && process.env.VERCEL_GIT_COMMIT_SHA
        ? {
            releaseName: process.env.VERCEL_GIT_REPO_SLUG,
            releaseVersion: process.env.VERCEL_GIT_COMMIT_SHA,
          }
        : {};

      // Ensure .tsx and .ts are in resolve extensions (CRA includes them by default, but ensure they're present)
      if (webpackConfig.resolve) {
        const existingExtensions = webpackConfig.resolve.extensions || [];
        if (!existingExtensions.includes('.tsx')) {
          webpackConfig.resolve.extensions = ['.tsx', '.ts', ...existingExtensions];
        }
      }

      // Disable hot reload completely if environment variable is set
      if (config.disableHotReload) {
        // Remove hot reload related plugins
        webpackConfig.plugins = webpackConfig.plugins.filter(plugin => {
          return !(plugin.constructor.name === 'HotModuleReplacementPlugin');
        });

        // Disable watch mode
        webpackConfig.watch = false;
        webpackConfig.watchOptions = {
          ignored: /.*/, // Ignore all files
        };
      } else {
        // Add ignored patterns to reduce watched directories
        webpackConfig.watchOptions = {
          ...webpackConfig.watchOptions,
          ignored: [
            '**/node_modules/**',
            '**/.git/**',
            '**/build/**',
            '**/dist/**',
            '**/coverage/**',
            '**/public/**',
          ],
        };
      }

      // Production optimizations
      if (isProduction) {
        // Optimization configuration
        webpackConfig.optimization = {
          ...webpackConfig.optimization,
          usedExports: true,
          concatenateModules: true,
          minimize: true,
          minimizer: [
            ...(webpackConfig.optimization.minimizer || []),
          ],
          // Optimize chunk splitting cleanly without aggressive maxSize fragmentation
          splitChunks: {
            chunks: 'all',
            cacheGroups: {
              default: false,
              vendors: false,
              // React ecosystem chunk (highest priority)
              react: {
                name: 'react-vendor',
                test: /[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|@tanstack)[\\/]/,
                chunks: 'all',
                priority: 40,
                reuseExistingChunk: true,
                enforce: true,
              },
              // Radix UI components
              radix: {
                name: 'radix-vendor',
                test: /[\\/]node_modules[\\/]@radix-ui[\\/]/,
                chunks: 'all',
                priority: 30,
                reuseExistingChunk: true,
                enforce: true,
              },
              // Supabase and network libraries
              supabase: {
                name: 'supabase-vendor',
                test: /[\\/]node_modules[\\/](@supabase|axios)[\\/]/,
                chunks: 'all',
                priority: 25,
                reuseExistingChunk: true,
              },
              // Other node_modules
              vendor: {
                name: 'vendor-bundle',
                chunks: 'all',
                test: /[\\/]node_modules[\\/]/,
                priority: 20,
                reuseExistingChunk: true,
                minChunks: 1,
              },
              // Common code shared across multiple chunks
              common: {
                name: 'common-bundle',
                minChunks: 2,
                chunks: 'all',
                priority: 10,
                reuseExistingChunk: true,
              },
            },
          },
          // Runtime chunk for better caching
          runtimeChunk: {
            name: 'runtime',
          },
        };

        // The PostHog plugin emits its own maps when uploading; otherwise preserve the existing maps.
        webpackConfig.devtool = posthogSourcemapsEnabled ? false : 'source-map';
        webpackConfig.plugins.push(new PosthogWebpackPlugin({
          personalApiKey: process.env.POSTHOG_API_KEY || '',
          projectId: process.env.POSTHOG_PROJECT_ID,
          host: process.env.POSTHOG_HOST,
          sourcemaps: {
            enabled: posthogSourcemapsEnabled,
            deleteAfterUpload: true,
            ...posthogVercelRelease,
          },
        }));

        // Performance hints - disabled in CI to prevent build failures
        // Bundle size is acceptable for this application
        webpackConfig.performance = {
          hints: false, // Disable performance warnings to prevent CI build failures
          maxEntrypointSize: 2000000, // 2MB - increased limit
          maxAssetSize: 2000000, // 2MB - increased limit
        };

        // CSS optimization
        const MiniCssExtractPlugin = webpackConfig.plugins.find(
          plugin => plugin.constructor.name === 'MiniCssExtractPlugin'
        );
        if (MiniCssExtractPlugin) {
          MiniCssExtractPlugin.options = {
            ...MiniCssExtractPlugin.options,
            filename: 'static/css/[name].[contenthash:8].css',
            chunkFilename: 'static/css/[name].[contenthash:8].chunk.css',
            ignoreOrder: true, // Suppress warnings about order
          };
        }
      } else {
        // Development optimizations
        webpackConfig.optimization = {
          ...webpackConfig.optimization,
          removeAvailableModules: false,
          removeEmptyChunks: false,
          splitChunks: false, // Disable code splitting in dev for faster builds
        };
      }

      // Add health check plugin to webpack if enabled
      if (config.enableHealthCheck && healthPluginInstance) {
        webpackConfig.plugins.push(healthPluginInstance);
      }

      // Add Webpack Bundle Analyzer if enabled and available
      if (config.enableBundleAnalyzer && BundleAnalyzerPlugin) {
        webpackConfig.plugins.push(new BundleAnalyzerPlugin({
          analyzerMode: 'static', // Generates a static HTML file
          reportFilename: 'bundle-report.html',
          openAnalyzer: false, // Don't open browser automatically
        }));
      }

      // Add chunk preloading for critical routes in production
      if (isProduction && webpackConfig.plugins) {
        const HtmlWebpackPlugin = webpackConfig.plugins.find(
          plugin => plugin.constructor.name === 'HtmlWebpackPlugin'
        );
        if (HtmlWebpackPlugin) {
          // Modify HTML plugin to add preload hints for critical chunks
          const originalOptions = HtmlWebpackPlugin.userOptions || {};
          HtmlWebpackPlugin.userOptions = {
            ...originalOptions,
            // Preload critical chunks
            preload: ['runtime', 'react', 'main'],
            // Prefetch non-critical chunks
            prefetch: ['vendor', 'radix', 'common'],
          };
        }
      }

      return webpackConfig;
    },
  },
};

// Only add babel plugin if visual editing is enabled
if (config.enableVisualEdits) {
  webpackConfig.babel = {
    plugins: [babelMetadataPlugin],
  };
}

// Setup dev server with visual edits and/or health check
if (config.enableVisualEdits || config.enableHealthCheck) {
  webpackConfig.devServer = (devServerConfig) => {
    // Apply visual edits dev server setup if enabled
    if (config.enableVisualEdits && setupDevServer) {
      devServerConfig = setupDevServer(devServerConfig);
    }

    // Add health check endpoints if enabled
    if (config.enableHealthCheck && setupHealthEndpoints && healthPluginInstance) {
      const originalSetupMiddlewares = devServerConfig.setupMiddlewares;

      devServerConfig.setupMiddlewares = (middlewares, devServer) => {
        // Call original setup if exists
        if (originalSetupMiddlewares) {
          middlewares = originalSetupMiddlewares(middlewares, devServer);
        }

        // Setup health endpoints
        setupHealthEndpoints(devServer, healthPluginInstance);

        return middlewares;
      };
    }

    return devServerConfig;
  };
}

module.exports = webpackConfig;
