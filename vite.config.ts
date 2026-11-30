import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// O Electron carrega o build de `dist/` via file://, por isso base precisa ser relativo.
export default defineConfig({
  base: "./",
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "chrome120",
  },
});
