import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        // Third party code changes less often than the app: keep it in its own cached chunk.
        // The string tables get one for the same reason.
        codeSplitting: {
          groups: [
            { name: "vendor", test: /node_modules/ },
            { name: "strings", test: /src[/]i18n[/]en[/]/ },
          ],
        },
      },
    },
  },
  server: {
    port: 5180,
    allowedHosts: process.env.MARSCAL_PREVIEW_HOST ? [process.env.MARSCAL_PREVIEW_HOST] : undefined,
    strictPort: true,
    proxy: {
      // `/oauth/authorize` is a page of the web app; the rest is for connected apps.
      "^/(api|mcp|oauth/token|oauth/revoke|\\.well-known)(/|\\?|$)": {
        target: "http://127.0.0.1:3000",
        changeOrigin: false,
      },
    },
  },
});
