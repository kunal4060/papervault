import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  // GitHub Pages project site: https://kunal4060.github.io/papervault/
  base: '/papervault/',
  build: {
    chunkSizeWarningLimit: 800,
    // Never preload the heavy 3D / PDF chunks from index.html: three is
    // only needed by the lazily-mounted hero/vault scenes and pdfjs only
    // by the lazy Upload route. They still load via the import graph when
    // those components/routes mount — this just drops the preload hint
    // so first paint isn't competing with them.
    modulePreload: {
      resolveDependencies(_filename, deps) {
        return deps.filter(
          (dep) => !/(^|\/)(three|pdfjs)-[^/]*\.js$/.test(dep)
        );
      },
    },
    rollupOptions: {
      output: {
        // Named vendor chunks keep three/pdfjs/firebase out of the entry
        // chunk and shared (not duplicated) across lazy routes. Combined
        // with route-level React.lazy in App.jsx, pdfjs ships only with
        // Upload and three only with the lazy 3D scenes; firebase stays
        // in the initial graph because Home/Navbar need auth + stats.
        manualChunks(id) {
          if (id.includes('node_modules/three')) {
            return 'three'
          }
          if (id.includes('node_modules/pdfjs-dist')) {
            return 'pdfjs'
          }
          if (id.includes('node_modules/firebase') || id.includes('node_modules/@firebase')) {
            return 'firebase'
          }
          if (
            id.includes('node_modules/react') ||
            id.includes('node_modules/react-dom') ||
            id.includes('node_modules/react-router')
          ) {
            return 'vendor'
          }
        },
      },
    },
  },
})
