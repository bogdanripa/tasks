// Renders the app icon and splash image from the Mustered mark (web/src/Logo.tsx) with the preinstalled
// Chromium: `npm run icons` (Playwright, from the project or the global install). The iOS icon is a
// full-bleed square: iOS rounds the corners itself.
const path = require('node:path');
const { chromium } = require('playwright');

const out = (f) => path.join(__dirname, '../assets/images', f);
const mark = (bg) => `
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="100%" height="100%">
    ${bg ? '<rect width="32" height="32" fill="#F5B301"/>' : '<rect width="32" height="32" rx="8" fill="#F5B301"/>'}
    <g fill="#231B0E"><circle cx="8" cy="16" r="3.6"/><rect x="12.4" y="12.4" width="7.2" height="7.2" rx="1.6"/><circle cx="24" cy="16" r="3.6"/></g>
  </svg>`;

// Android layers: the system crops the adaptive icon to its middle two thirds, and draws the monochrome and
// notification icons from their alpha only.
const glyph = (fill, scale) => `
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="${16 - 16 / scale} ${16 - 16 / scale} ${32 / scale} ${32 / scale}" width="100%" height="100%">
    <g fill="${fill}"><circle cx="8" cy="16" r="3.6"/><rect x="12.4" y="12.4" width="7.2" height="7.2" rx="1.6"/><circle cx="24" cy="16" r="3.6"/></g>
  </svg>`;

(async () => {
const browser = await chromium.launch();
const page = await browser.newPage();
for (const [file, size, svg] of [
  ['icon.png', 1024, mark(true)], ['splash-icon.png', 512, mark(false)],
  ['adaptive-icon.png', 1024, glyph('#231B0E', 0.62)], ['monochrome-icon.png', 1024, glyph('#fff', 0.62)], ['notification-icon.png', 96, glyph('#fff', 1.1)],
]) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`);
  await page.screenshot({ path: out(file), omitBackground: file !== 'icon.png' });
  console.log('wrote', file);
}
await browser.close();
})();
