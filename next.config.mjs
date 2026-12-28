/** @type {import('next').NextConfig} */
const nextConfig = {
  ...(process.env.NOTER_EXPORT === 'pages' ? { output: 'export' } : {}),
  env: { NEXT_PUBLIC_SHELL_VERSION: process.env.CF_PAGES_COMMIT_SHA || process.env.VERCEL_GIT_COMMIT_SHA || Date.now().toString() },
  reactStrictMode: false, // Disabled to prevent double-rendering issues with TipTap
};

export default nextConfig;



