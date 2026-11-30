import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
if (process.env.VERCEL === "1") {
  for (const name of ["VITE_CONVEX_URL", "VITE_CONVEX_SITE_URL"]) {
    if (!process.env[name]?.startsWith("https://"))
      throw new Error(`${name} must be a hosted HTTPS Convex endpoint.`);
  }
}
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5174, host: "0.0.0.0" },
  resolve: { dedupe: ["react", "react-dom", "convex", "better-auth"] },
});
