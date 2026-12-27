/** @type {import('next').NextConfig} */
// NEXT_DIST_DIR lets a verification build run without clobbering a live `next dev` (.next).
export default { reactStrictMode: true, ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}) };
