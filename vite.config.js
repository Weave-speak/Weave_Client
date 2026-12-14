import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';

// Two build targets from one source tree.
//
//   browser  — served by a Weave server itself, so the server address is its own origin
//   desktop  — an Electron shell that ships blank and is pointed at a server
//
// The difference is a build-time constant rather than a runtime check, so the browser
// bundle does not carry server-management UI it can never use, and the desktop bundle
// does not carry an origin assumption that is false for it.
//
// The target is selected with vite's own `--mode` flag rather than an environment variable,
// because `WEAVE_TARGET=desktop npm run build` is not a thing that works on Windows: npm
// runs scripts through cmd, which has no inline environment prefix. The variable still
// works when it is set, for anyone who prefers it.
export default defineConfig(({ mode }) => {
    const target = process.env.WEAVE_TARGET ?? (mode === 'desktop' ? 'desktop' : mode === 'guided' ? 'guided' : 'browser');

    // The third build: the guided phone app (src/guided). A separate page with its own
    // service worker, served by a Weave server at /sis/. Built for iPhone Safari as well as
    // Chromium, since an iPhone is the device it exists for.
    if (target === 'guided') {
        return {
            base: './',
            publicDir: 'src/guided/public',
            define: {
                __WEAVE_TARGET__: JSON.stringify('guided'),
                __WEAVE_VERSION__: JSON.stringify(process.env.npm_package_version ?? '0.0.0'),
            },
            build: {
                outDir: 'dist-guided',
                emptyOutDir: true,
                target: ['safari16', 'chrome120'],
                sourcemap: true,
                rollupOptions: {
                    input: { main: 'guided.html', sw: 'src/guided/sw.js' },
                    output: {
                        // The worker at a fixed name beside the page: its scope is the
                        // directory it is served from, and the page registers it by name.
                        entryFileNames: (chunk) => (chunk.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js'),
                    },
                },
            },
            plugins: [{
                // The server serves index.html for /sis/; the source page has its own name so
                // it does not collide with the main app's index.html.
                name: 'guided-index',
                closeBundle() {
                    const from = path.resolve('dist-guided', 'guided.html');
                    if (fs.existsSync(from)) fs.renameSync(from, path.resolve('dist-guided', 'index.html'));
                },
            }],
            server: { port: 5174, strictPort: true },
        };
    }

    return {
        base: './',
        define: {
            __WEAVE_TARGET__: JSON.stringify(target),
            __WEAVE_VERSION__: JSON.stringify(process.env.npm_package_version ?? '0.0.0'),
        },
        build: {
            outDir: target === 'desktop' ? 'dist-electron/renderer' : 'dist',
            emptyOutDir: true,
            target: 'chrome120',
            sourcemap: true,
        },
        server: {
            port: 5173,
            // During development the client runs on its own origin and talks to a real server,
            // which is the same cross-origin path the desktop build uses in production. That
            // is deliberate: it exercises CORS in development rather than discovering it later.
            strictPort: true,
        },
    };
});
