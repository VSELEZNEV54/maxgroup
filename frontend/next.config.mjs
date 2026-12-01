/** @type {import('next').NextConfig} */
const nextConfig = {
  output: 'standalone',
  poweredByHeader: false,
  trailingSlash: true,
  skipTrailingSlashRedirect: true,
  basePath: process.env.MAXGROUP_PAGES_BASE ?? '',
};

export default nextConfig;
