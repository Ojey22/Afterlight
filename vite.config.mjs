// Vite configuration for AFTERLIGHT.
//
// One setting, for one documented reason: `base: './'` makes the built page reference its bundled
// JavaScript and CSS with relative URLs (./assets/...). The same dist/ then works both at a domain
// root (Vercel, Netlify) and under a sub-path (a GitHub Pages project site, /<repo>/). With Vite's
// default absolute base ('/'), the sub-path deployment would load a blank page.
//
// Everything else uses Vite's defaults: index.html at the project root is the entry, public/ is
// copied unchanged into dist/ (the soundtrack), and the output goes to dist/.
export default {
  base: './',
};
