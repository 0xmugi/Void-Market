/**
 * Vite config — TanStack Start + Nitro for Vercel deployment.
 *
 * Followed the official Vercel guide:
 *   https://vercel.com/docs/frameworks/full-stack/tanstack-start
 *
 * Plugin order matters. tanstackStart() must come before nitro() and
 * viteReact() per TanStack docs.
 */
import { defineConfig } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import tsConfigPaths from "vite-tsconfig-paths";
import { nitro } from "nitro/vite";

export default defineConfig({
  plugins: [
    tsConfigPaths(),
    tailwindcss(),
    tanstackStart(),
    nitro(),
    viteReact(),
  ],
  server: {
    port: 5173,
    host: true,
  },
});
