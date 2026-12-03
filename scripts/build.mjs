import { copyFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const read = (path, encoding) => readFile(new URL(path, root), encoding);
const asDataUrl = (mime, buffer) => 'data:' + mime + ';base64,' + buffer.toString('base64');

const packageInfo = JSON.parse(await read('package.json', 'utf8'));
const examples = JSON.parse(await read('src/examples.json', 'utf8'));
const files = (await readdir(new URL('src/demo/', root))).filter(file => file.endsWith('.webp')).sort();
const images = Object.fromEntries(await Promise.all(files.map(async (file) => [
  file.slice(0, -5),
  asDataUrl('image/webp', await read('src/demo/' + file)),
])));
for (const example of examples) {
  for (const card of example.cards) {
    if (card.image && !Object.hasOwn(images, card.image)) {
      throw new Error('Missing image for example ' + example.id + ': ' + card.image);
    }
  }
}
const font = asDataUrl('font/woff2', await read('src/fonts/geist-latin.woff2'));
const face = '@font-face{font-family:Geist;font-style:normal;font-weight:400 900;font-display:swap;src:url(' +
  font + ') format("woff2")}';
const fontLicense = await read('src/fonts/OFL.txt', 'utf8');
const subject=await read('src/subject.js','utf8');
const palette=await read('src/palette.js','utf8');
const bulk = await read('src/bulk.js','utf8');
const app = (await read('src/app.js', 'utf8'))
  .replace('/* IMAGES */ {}', () => JSON.stringify(images))
  .replace('/* EXAMPLES */ []', () => JSON.stringify(examples))
  .replace('/* PHOTO PALETTE */', () => palette)
  .replace('/* SUBJECT EDITOR */', () => subject)
  .replace('/* BULK IMPORT */', () => bulk)
  .replace('__APP_VERSION__', packageInfo.version);
const html = (await read('src/index.html', 'utf8'))
  .replace('/* FONTS */', () => face)
  .replace('/* APP */', () => app)
  .replace('/* ANALYTICS */', '<script defer src="https://cloud.umami.is/script.js" data-website-id="e01c9f78-4607-4e60-b01c-77c8190b12b4" data-domains="pingye.xiaosang.cc,xiaosang.cc"></script>')
  .replace('</body>', '<script type="text/plain" id="font-license">\n' + fontLicense + '\n</script>\n</body>');

await mkdir(new URL('dist/', root), { recursive: true });
await writeFile(new URL('dist/index.html', root), html);

const subjectDir=new URL('dist/subject/',root);
await mkdir(subjectDir,{recursive:true});
for (const file of ['worker.mjs','u2netp.onnx','U2NET-LICENSE.txt','ORT-LICENSE.txt']) {
  await copyFile(new URL('src/subject/'+file,root),new URL(file,subjectDir));
}
for (const file of ['ort.wasm.min.mjs','ort-wasm-simd-threaded.mjs','ort-wasm-simd-threaded.wasm']) {
  await copyFile(new URL('node_modules/onnxruntime-web/dist/'+file,root),new URL(file,subjectDir));
}
