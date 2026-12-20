import type {NextConfig} from 'next';

const isGithubPages = process.env.GITHUB_PAGES === 'true';
const basePath = isGithubPages ? process.env.NEXT_PUBLIC_BASE_PATH || '' : '';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  eslint: {
    ignoreDuringBuilds: true,
  },
  typescript: {
    ignoreBuildErrors: false,
  },
  // Allow access to remote image placeholder.
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'picsum.photos',
        port: '',
        pathname: '/**', // This allows any path under the hostname
      },
    ],
  },
  output: isGithubPages ? 'export' : 'standalone',
  ...(isGithubPages ? { trailingSlash: true } : {}),
  ...(basePath ? { basePath, assetPrefix: basePath } : {}),
  transpilePackages: ['motion'],
  serverExternalPackages: ['three', 'three-gpu-pathtracer', 'three-mesh-bvh'],
  onDemandEntries: {
    maxInactiveAge: 20 * 1000,
    pagesBufferLength: 2,
  },
  experimental: {
    webpackMemoryOptimizations: true,
    optimizePackageImports: ['lucide-react'],
  },
  webpack: (config, {dev}) => {
    // Allow guarded optional forward-compat properties on namespace imports (e.g. THREE.GPUTimer in three-gpu-pathtracer)
    config.module = config.module || {};
    config.module.strictExportPresence = false;
    config.module.parser = {
      ...config.module.parser,
      javascript: {
        ...config.module.parser?.javascript,
        exportsPresence: false,
      },
    };
    // HMR is disabled in AI Studio via DISABLE_HMR env var.
    // Do not modify—file watching is disabled to prevent flickering during agent edits.
    if (dev && process.env.DISABLE_HMR === 'true') {
      config.watchOptions = {
        ignored: /.*/,
      };
      // Avoid retaining large webpack filesystem/memory cache packs in the 4GB container tmpfs
      config.cache = false;
    }
    return config;
  },
};

export default nextConfig;
