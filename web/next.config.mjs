/** The page is exported as plain files that FastAPI serves, so there is no Node server to run. */
const nextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
}

export default nextConfig
