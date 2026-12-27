'use strict';

// Compare the actual browser-decoded SDR base to the approved, same-size sRGB
// reference. Only numeric summaries and hashes leave the private preparation job.
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { resolve, join } = require('node:path');
const policy = require('../portfolio-rendition-spec.json').colour;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

// Serializable for Playwright. D65, sRGB, CIELAB. Keep signed channel errors:
// absolute errors and luma alone cannot tell a green cast from compression noise.
function measure(pixels, reference) {
  if (!pixels.length || pixels.length % 4 || (reference && reference.length !== pixels.length))
    throw new Error('Expected matching RGBA pixels');
  const linear = Array.from({length: 256}, (_, i) => {
    const v = i / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  const f = v => v > (6/29)**3 ? Math.cbrt(v) : v * 841/108 + 4/29;
  const lab = (p, i) => {
    const r = linear[p[i]], g = linear[p[i+1]], b = linear[p[i+2]];
    const x = f((0.4124564*r + 0.3575761*g + 0.1804375*b)/0.95047);
    const y = f(0.2126729*r + 0.7151522*g + 0.0721750*b);
    const z = f((0.0193339*r + 0.1191920*g + 0.9503041*b)/1.08883);
    return [116*y-16, 500*(x-y), 200*(y-z)];
  };
  const make = () => ({count:0, a:0, b:0});
  const all = make(), neutral = make(), shadow = make(), target = make();
  const add = (group,a,b) => { group.count++; group.a+=a; group.b+=b; };
  const regions = {neutral:[0,0], shadow:[0,0]};
  let cb = 0, cr = 0;
  for (let i=0; i<pixels.length; i+=4) {
    if (pixels[i+3] !== 255 || (reference && reference[i+3] !== 255))
      throw new Error('Composite against the approved background before measurement');
    const [,a,b] = lab(pixels,i);
    add(all,a,b);
    if (!reference) continue;
    const [light,ra,rb] = lab(reference,i);
    add(target,ra,rb);
    const dr=pixels[i]-reference[i], dg=pixels[i+1]-reference[i+1], db=pixels[i+2]-reference[i+2];
    const dy = 0.2126*dr + 0.7152*dg + 0.0722*db;
    const u = (db-dy)*1023/(255*2*(1-0.0722)), v = (dr-dy)*1023/(255*2*(1-0.2126));
    cb += u;
    cr += v;
    if (ra*ra+rb*rb < 25) {
      add(neutral,a-ra,b-rb);
      regions.neutral[0]+=u; regions.neutral[1]+=v;
    }
    if (light < 35) {
      add(shadow,a-ra,b-rb);
      regions.shadow[0]+=u; regions.shadow[1]+=v;
    }
  }
  const round = v => Math.round(v*1e6)/1e6;
  const mean = g => ({pixels:g.count, a:round(g.a/(g.count||1)), b:round(g.b/(g.count||1))});
  if (!reference) return mean(all);
  const region = (s,pair) => ({...mean(s),residualCbCr:pair.map(x=>round(x/(s.count||1)))});
  return {reference:mean(target),decoded:mean(all),
          neutral:region(neutral,regions.neutral),shadow:region(shadow,regions.shadow),
          residualCbCr:[round(cb/all.count),round(cr/all.count)]};
}

function withinLimit(a,b) {
  return Math.max(Math.abs(a), Math.abs(b)) <= policy.maxMeanAxisError + 1e-9;
}

function passes(result) {
  const {reference:r,decoded:d} = result;
  return withinLimit(d.a-r.a, d.b-r.b) &&
    [result.neutral,result.shadow].every(s => s.pixels < policy.minimumRegionPixels || withinLimit(s.a,s.b));
}

async function browserRun(fn) {
  const { chromium } = require('playwright');
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined,
                                         ignoreDefaultArgs:['--no-startup-window'],
                                         args:['--disable-gpu','--force-color-profile=srgb']});
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => route.abort());
    await page.addScriptTag({content:measure.toString()});
    const decode = (avif, reference) => page.evaluate(async ({candidate, master}) => {
      async function rgba(url) {
        const image = new Image();
        image.src = url;
        await image.decode();
        const canvas = document.createElement('canvas');
        const width = canvas.width = image.naturalWidth;
        const height = canvas.height = image.naturalHeight;
        const ctx = canvas.getContext('2d',{colorSpace:'srgb',willReadFrequently:true});
        ctx.drawImage(image, 0, 0);
        return {width,height,pixels:ctx.getImageData(0,0,width,height).data};
      }
      const output = await rgba(candidate);
      const ref = master ? await rgba(master) : null;
      if (ref && (output.width !== ref.width || output.height !== ref.height))
        throw new Error('Reference and output must have identical dimensions');
      return {width:output.width,height:output.height,stats:measure(output.pixels,ref?.pixels)};
    }, {candidate:'data:image/avif;base64,'+avif.toString('base64'),
        master:reference ? 'data:image/png;base64,'+reference.toString('base64') : null});
    await fn(decode, browser.version());
  } finally { await browser.close(); }
}

async function main(args) {
  if (args[0] === '--plan' && [2,3].includes(args.length)) {
    const jobs = JSON.parse(fs.readFileSync(args[1],'utf8'));
    if (!jobs.length) return;
    await browserRun(async decode => {
      for (const {file,sha256,reference,url} of jobs) {
        if (!/^galleries\/[a-z0-9-]+\/(1440p|4k)\/[^/\\]+\.avif$/.test(file))
          throw new Error('Invalid public AVIF path');
        if (!/^https:\/\/digital-shamans-gallery-media\.bonnydolphin3\.chatgpt\.site\/public-renditions\/[a-z0-9-]+\/(1440p|4k)\/[a-f0-9]{40}\/[a-zA-Z0-9_.-]+\.avif$/.test(url))
          throw new Error('Invalid Gallery Media URL');
        const response = await fetch(url,{redirect:'error',signal:AbortSignal.timeout(30000)});
        if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'image/avif')
          throw new Error('Gallery Media AVIF unavailable: '+file);
        const bytes = Buffer.from(await response.arrayBuffer());
        if (sha(bytes) !== sha256) throw new Error('Colour-check file changed: '+file);
        const {stats:s} = await decode(bytes);
        if (s.pixels !== reference.pixels || !withinLimit(s.a-reference.a,s.b-reference.b))
          throw new Error('Browser hue deviation: '+file);
      }
    });
    console.log('Verified browser colour on '+jobs.length+' changed AVIFs.');
    return;
  }
  const automatic = args[0] === '--feedback';
  if (automatic) args = args.slice(1);
  if (![5,7].includes(args.length)) throw new Error('Use reference.png candidate.avif sourceGitBlob cb cr [neutralCb neutralCr]');
  const [refFile,avifFile,sourceBlob,...offsets] = args;
  const appliedCbCr = offsets.map(Number);
  if (!/^[0-9a-f]{40}$/.test(sourceBlob) || !appliedCbCr.every(Number.isFinite))
    throw new Error('Invalid source blob or compensation');
  const reference = fs.readFileSync(resolve(refFile)), output = fs.readFileSync(resolve(avifFile));
  if (reference.subarray(0,8).toString('hex') !== '89504e470d0a1a0a' ||
      output.subarray(4,12).toString('ascii') !== 'ftypavif') throw new Error('Expected PNG and AVIF');
  await browserRun(async (decode, version) => {
    const {width,height,stats} = await decode(output,reference);
    const result = {method:policy.method,browser:'Chromium '+version,sourceBlob,
                    referenceSha256:sha(reference),outputSha256:sha(output),width,height,appliedCbCr,...stats};
    process.stdout.write(JSON.stringify(result,null,2)+'\n');
    if (!passes(result)) {
      if (automatic) {
        process.exitCode = 2;  // A measured miss, distinct from a broken decode or tool error.
        return;
      }
      console.error('Rejected. Diagnose the conversion. For uniform drift only, suggested cumulative Cb/Cr correction:',
                    appliedCbCr.slice(0,2).map((v,i)=>+(v-stats.residualCbCr[i]).toFixed(6)));
      process.exitCode = 1;
    }
  });
}

module.exports = {measure,passes};
if (require.main === module) main(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});
