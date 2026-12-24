import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { securityHeaders } from "./securityHeaders.ts";

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // The same fallback as src/api.ts, so the policy allows the address the build talks to.
  const apiUrl = loadEnv(mode, process.cwd(), "VITE_").VITE_API_URL ?? "http://localhost:8000";
  const headers = securityHeaders(apiUrl);
  // The dev server adds inline scripts and styles for live reload, which the policy would block.
  const devHeaders = Object.fromEntries(
    Object.entries(headers).filter(([name]) => name !== "Content-Security-Policy"),
  );
  return {
    plugins: [react()],
    server: { headers: devHeaders },
    preview: { headers },
  };
});
