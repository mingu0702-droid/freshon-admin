import {readFileSync} from 'node:fs';
import {join} from 'node:path';

const coarsePath=/^\/assets\/franchise-boundaries-v1\/(?:national|regions|province-(?:[1-9]|1[0-7]))\.json$/;
const immutableLegalPath=/^\/legal-boundaries\/v1\/[a-f0-9]{64}\/emd-\d{5}-\d+\.json$/;
const legalPath=/^\/legal-boundaries\/v1\/(?:manifest|emd-[a-z0-9-]{1,48})\.json$/;

const flatLegalShard=/^\/legal-boundaries\/v1\/(emd-\d{5}-\d+\.json)$/;
function installedLegalRelease(publicDir) {
  try {
    const manifest=JSON.parse(readFileSync(join(publicDir,'legal-boundaries/v1/manifest.json'),'utf8'));
    if(manifest.schema==='opsmap-legal-boundaries-v1'&&/^[a-f0-9]{64}$/.test(manifest.release||''))return manifest.release;
  } catch {
    // The map can run with legacy or unavailable legal boundary data.
  }
  return '';
}

export function mountOpsmapBoundaryStatic(router, publicDir) {
  const release=installedLegalRelease(publicDir);
  router.get([coarsePath,legalPath,immutableLegalPath],(req,res,next)=>{
    // SGIS aggregate geometry is independent of the staff session. The legal
    // v1 publication can replace its manifest and legacy shards together, so validate
    // those objects before reuse. Content-addressed shards have stable bytes.
    const cache=coarsePath.test(req.path)?'public, max-age=1800, must-revalidate':
      immutableLegalPath.test(req.path)?'public, max-age=31536000, immutable':'public, no-cache';
    res.set('Cache-Control',cache);
    res.vary('Accept-Encoding');
    // Tabs with an old manifest can still use flat URLs during rollout.
    const legacy=release&&flatLegalShard.exec(req.path);
    const filename=legacy?'legal-boundaries/v1/'+release+'/'+legacy[1]:req.path.slice(1);
    res.sendFile(filename,{root:publicDir,cacheControl:false},error=>{
      if (!error||res.headersSent) return;
      res.set('Cache-Control','no-store');
      if (error.status===404) return res.status(404).end();
      next(error);
    });
  });
}
