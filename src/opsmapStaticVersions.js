import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

// Only local, versioned code and style references in the public shell qualify.
// A previous deployment's URL must not cache a response from another version.
export function versionPublicShell(html, root) {
  const assets=new Map();
  const page=html.replace(/\b(src|href)="([a-z0-9-]+\.(?:js|mjs|css))\?v=([a-z0-9_-]+)"/gi,
    (match,attribute,file,release)=>{
      let entry=assets.get(file);
      if(!entry){
        const hash=createHash('sha256').update(readFileSync(join(root,file))).digest('hex').slice(0,24);
        entry={hash,urls:new Set()};
        assets.set(file,entry);
      }
      const url=file+'?v='+release+'-'+entry.hash;
      entry.urls.add('/'+url);
      return attribute+'="'+url+'"';
    });
  return {page, setHeaders(res,file){
    const name=file.split(/[\\/]/).pop();
    if(assets.get(name)?.urls.has(res.req?.url))
      res.setHeader('Cache-Control','private, max-age=86400, immutable');
  }};
}
