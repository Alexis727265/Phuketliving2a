import {build} from 'esbuild';
import {mkdir,copyFile,rm,readFile,writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
execFileSync(process.execPath,['--test','tests/backend-validation.test.mjs','tests/client-search.test.mjs','tests/handler.test.mjs','tests/image-sizing.test.js','tests/sharing.test.mjs','tests/coastal.test.mjs','tests/cloudflare-migration.test.mjs','tests/listing-views.test.mjs'],{stdio:'inherit'});
await rm('dist',{recursive:true,force:true});await mkdir('dist/backend',{recursive:true});
await mkdir('dist/cloudflare',{recursive:true});
const files=['cloudflare/client.mjs','cloudflare/listing.mjs','index.html','privacy.html','terms.html','cookies.html','refunds.html','privacy-choices.mjs','styles.css','favicon.svg','config.mjs','data.mjs','pricing.mjs','ui.mjs','main.mjs','listing-views.mjs','admin.mjs','areas.mjs','phuket-map.mjs','phuket-terrain.mjs','discovery.mjs','backend/client.mjs','backend/search.mjs','sharing.mjs','video.mjs'];
const assets={};for(const file of files){await copyFile(file,'dist/'+file);assets['/'+file]=await readFile(file,'utf8');}
// Bundle only the initial public app. Admin and the full-quality interactive
// map remain lazy. These bundles replace dependency waterfalls, not graphics.
const version=source=>createHash('sha256').update(source).digest('hex').slice(0,16);
const bundleOptions={bundle:true,platform:'browser',target:'es2022',format:'esm',minify:true,write:false,legalComments:'none'};
const mapBundle=(await build({...bundleOptions,entryPoints:['phuket-map.mjs']})).outputFiles[0].text;
assets['/phuket-map.bundle.mjs']=mapBundle;
await writeFile('dist/phuket-map.bundle.mjs',mapBundle);
const mainBundle=(await build({...bundleOptions,entryPoints:['main.mjs'],
  plugins:[{name:'lazy-public-modules',setup(build){
    build.onResolve({filter:/^\.\/phuket-map\.mjs\?v=2$/},()=>({path:'./phuket-map.bundle.mjs?v='+version(mapBundle),external:true}));
    build.onResolve({filter:/^\.\/admin\.mjs$/},()=>({path:'./admin.mjs',external:true}));
  }}]
})).outputFiles[0].text;
assets['/main.bundle.mjs']=mainBundle;
await writeFile('dist/main.bundle.mjs',mainBundle);
assets['/index.html']=assets['/index.html']
  .replace(/<link rel="modulepreload"[^>]*>/g,'')
  .replace('src="/main.mjs"','src="/main.bundle.mjs?v='+version(mainBundle)+'"')
  .replace('src="/privacy-choices.mjs"', 'src="/privacy-choices.mjs?v='+version(assets['/privacy-choices.mjs'])+'"')
  .replace('href="/styles.css"','href="/styles.css?v='+version(assets['/styles.css'])+'"');
await writeFile('dist/index.html',assets['/index.html']);
const tus = (await readFile('node_modules/tus-js-client/dist/tus.min.js', 'utf8')).replace(/\n?\/\/# sourceMappingURL=.*$/, '');
const tusModule = `const module = { exports: {} };\nconst exports = module.exports;\n${tus}\nexport const { Upload } = module.exports;\n`;
assets['/tus.mjs'] = tusModule;
await writeFile('dist/tus.mjs', tusModule);
const binaryAssets = ['phuket-coast-1080.webp', 'brand-mark.png', 'phuket-living-logo.webp', 'phuket-coast-maksim-romashkin.webp', 'phuket-terrain.png', 'phuket-surface.webp'];
const binaryModules = [`function lazyAsset(path, load) {
  let value;
  Object.defineProperty(assets,path,{enumerable:true,get(){return value ??= load();}});
}
function decodeAsset(base64) {
  if(typeof Uint8Array.fromBase64==='function')return Uint8Array.fromBase64(base64);
  const raw=atob(base64),bytes=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
  return bytes;
}`];
// Precompress text at build time: no Worker CPU spent compressing each visit.
for(const file of ['/main.bundle.mjs','/phuket-map.bundle.mjs','/styles.css','/privacy-choices.mjs']){
  const packed=gzipSync(assets[file],{level:9}).toString('base64');
  binaryModules.push(`lazyAsset(${JSON.stringify('gzip:'+file)}, () => decodeAsset(${JSON.stringify(packed)}));`);
}
for (const file of binaryAssets) {
  await copyFile(file, 'dist/' + file);
  const base64 = (await readFile(file)).toString('base64');
  binaryModules.push(`lazyAsset(${JSON.stringify('/' + file)}, () => decodeAsset(${JSON.stringify(base64)}));`);
}
// Keep both original textures in one response and preserve their individual URLs.
const elevationAsset = '/phuket-terrain.png';
const surfaceAsset = '/phuket-surface.webp';
const texturePack = '/phuket-map-textures.bin';
const elevation = await readFile('dist' + elevationAsset);
const packHeader = Buffer.alloc(4);
packHeader.writeUInt32BE(elevation.length);
await writeFile('dist' + texturePack, Buffer.concat([packHeader, elevation, await readFile('dist' + surfaceAsset)]));
binaryModules.push(`lazyAsset(${JSON.stringify(texturePack)}, () => new Blob([Uint8Array.of(${[...packHeader].join(',')}), assets[${JSON.stringify(elevationAsset)}], assets[${JSON.stringify(surfaceAsset)}]]));`);
await writeFile('dist/robots.txt','User-agent: *\nAllow: /\nDisallow: /admin\nSitemap: https://phuketliving.aleroy953.workers.dev/sitemap.xml\n');
await mkdir('release',{recursive:true});await writeFile('release/worker.mjs',`import {makeWorker} from './worker-runtime.mjs';\nconst assets=${JSON.stringify(assets)};\n${binaryModules.join('\n')}\nexport default makeWorker(assets);\n`);await build({entryPoints:['worker.mjs'],bundle:true,platform:'browser',target:'es2022',format:'esm',outfile:'release/worker-runtime.mjs'});await copyFile('config.mjs','release/config.mjs');
console.log('Built static assets and Cloudflare Worker.');
await copyFile('pricing.mjs','release/pricing.mjs');
await copyFile('video.mjs','release/video.mjs');


