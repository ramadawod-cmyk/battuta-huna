import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { sentryVitePlugin } from '@sentry/vite-plugin'

// Source maps for Sentry (M6): with SENTRY_AUTH_TOKEN set (a Netlify build setting), the build makes
// source maps, uploads them to the frontend project so production errors point to real code lines,
// then deletes them, so they are never served. Without the token, nothing changes.
const sentryUpload = Boolean(process.env.SENTRY_AUTH_TOKEN)

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      manifestFilename: 'manifest.json',
      includeAssets: ['favicon.svg', 'favicon-32.png', 'icons/apple-touch-icon.png'],
      manifest: {
        name: 'Battuta: Your AI travel planner',
        short_name: 'Battuta',
        description:
          "Plan a personalised itinerary with Battuta's AI travel planner, explore new places and get notified when you're near cultural sites.",
        start_url: '/plan',
        display: 'standalone',
        background_color: '#ffffff',
        theme_color: '#6155cc',
        orientation: 'portrait',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // The service worker gets no source maps: they would be written after the Sentry clean-up and served.
        sourcemap: false,
        globPatterns: ['**/*.{js,css,html,svg,png,ico}'],
        navigateFallback: '/index.html',
        runtimeCaching: [
          {
            // Place and city pictures, kept so trips saved for offline show them (src/lib/offlineTrips.ts).
            // Before the functions rule below: these proxied pictures never change for a given address.
            urlPattern: ({ url }) =>
              (url.pathname === '/.netlify/functions/wiki-image' && url.searchParams.has('img')) ||
              url.hostname === 'images.unsplash.com' ||
              url.hostname === 'upload.wikimedia.org',
            handler: 'CacheFirst',
            options: {
              cacheName: 'place-images',
              expiration: { maxEntries: 600, maxAgeSeconds: 60 * 60 * 24 * 60 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            // App data (Supabase/AI/Wikimedia proxies) must always be fresh — never serve stale trip/site data from cache.
            urlPattern: /\/\.netlify\/functions\//,
            handler: 'NetworkOnly',
          },
          {
            urlPattern: /^https:\/\/\{?s\}?\.?tile\.openstreetmap\.org\//,
            handler: 'CacheFirst',
            options: {
              cacheName: 'osm-tiles',
              expiration: { maxEntries: 200, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
        ],
      },
    }),
    // Must come after the other plugins.
    sentryUpload &&
      sentryVitePlugin({
        org: 'battuta-huna',
        project: 'battuta-huna-frontend',
        authToken: process.env.SENTRY_AUTH_TOKEN,
        // Netlify's commit, so each error names the deploy it came from.
        release: { name: process.env.COMMIT_REF || undefined },
        sourcemaps: { delete: true },
        telemetry: false,
      }),
  ],
  build: {
    // 'hidden': maps for the upload only, with no link to them in the served files.
    sourcemap: sentryUpload ? 'hidden' : false,
  },
})
