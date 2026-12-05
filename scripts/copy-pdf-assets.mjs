// Copie les polices standard de pdf.js (rendu fidèle des PDF sans polices intégrées)
import fs from 'node:fs';
const src = 'node_modules/pdfjs-dist/standard_fonts';
const dst = 'public/pdfjs/standard_fonts';
if (fs.existsSync(src)) { fs.mkdirSync(dst, { recursive: true }); fs.cpSync(src, dst, { recursive: true }); }
