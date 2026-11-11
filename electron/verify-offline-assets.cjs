const fs = require('node:fs');
const path = require('node:path');

const dist = path.resolve(__dirname, '..', 'dist');
if (!fs.existsSync(dist) || !fs.statSync(dist).isDirectory()) {
  throw new Error('Vite dist directory is missing; the application bundle was not built.');
}

function collectFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(directory, entry.name);
    return entry.isDirectory() ? collectFiles(fullPath) : [fullPath];
  });
}

const files = collectFiles(dist);
const fontFiles = files.filter((file) => /\\.(woff2?|ttf|otf)$/i.test(file));
if (fontFiles.length === 0) {
  throw new Error('No local font files were emitted into dist; Persian typography would fall back offline.');
}

const htmlPath = path.join(dist, 'index.html');
if (!fs.existsSync(htmlPath)) throw new Error('Built index.html is missing.');
const html = fs.readFileSync(htmlPath, 'utf8');
const cssFiles = files.filter((file) => /\\.css$/i.test(file));
const css = cssFiles.map((file) => fs.readFileSync(file, 'utf8')).join('\\n');
const bundle = html + '\\n' + css;

if (!bundle.includes('Vazirmatn Variable')) {
  throw new Error('The local Vazirmatn Variable font family is not referenced by the built application.');
}
if (/https?:\\/\\/(?:fonts\\.googleapis\\.com|fonts\\.gstatic\\.com)/i.test(bundle)) {
  throw new Error('The built application still depends on Google Fonts over the network.');
}

console.log(`Offline Persian font bundle verified: ${fontFiles.length} local font file(s), ${cssFiles.length} stylesheet(s), no Google Fonts network dependency.`);
