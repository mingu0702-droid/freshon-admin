const coarsePath=/^\/assets\/franchise-boundaries-v1\/(?:national|regions|province-(?:[1-9]|1[0-7]))\.json$/;
const legalPath=/^\/legal-boundaries\/v1\/(?:manifest|emd-[a-z0-9-]{1,48})\.json$/;

export function mountOpsmapBoundaryStatic(router, publicDir) {
  router.get([coarsePath,legalPath],(req,res,next)=>{
    // SGIS aggregate geometry is independent of the staff session. The legal
    // v1 publication can replace its manifest and shards together, so validate
    // every requested legal object before using a cached copy.
    const cache=coarsePath.test(req.path)?'public, max-age=1800, must-revalidate':'public, no-cache';
    res.set('Cache-Control',cache);
    res.vary('Accept-Encoding');
    res.sendFile(req.path.slice(1),{root:publicDir,cacheControl:false},error=>{
      if (!error||res.headersSent) return;
      res.set('Cache-Control','no-store');
      if (error.status===404) return res.status(404).end();
      next(error);
    });
  });
}
