import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";

// JSX/TSX is compiled by Vite's built-in esbuild using the "react-jsx" runtime
// from tsconfig.json, so no extra React plugin is required for building.
export default defineConfig({
  plugins: [tailwindcss()],
  esbuild: {
    jsx: "automatic",
  },
  server: {
    port: 5173,
  },
});
