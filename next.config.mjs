/** @type {import('next').NextConfig} */
const nextConfig = {
  env: { NEXT_PUBLIC_SHELL_VERSION: process.env.VERCEL_GIT_COMMIT_SHA || Date.now().toString() },
  reactStrictMode: false, // Disabled to prevent double-rendering issues with TipTap
};

export default nextConfig;



