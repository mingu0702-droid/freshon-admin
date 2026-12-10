import {STAGE_ORIGIN, STAGE_SERVICE} from './stageScope.js';

if (process.env.OPSMAP_PRIMARY_COLLECTOR_APPROVED === '1') {
  const {createOpsmapCollectorApp,verifyOpsmapCollectorStorage} = await import('./opsmapCollector.js');
  await verifyOpsmapCollectorStorage();
  const app = createOpsmapCollectorApp();
  app.listen(Number(process.env.PORT || 10000), '0.0.0.0', () => app.emit('opsmap-stage-listening'));
} else if (process.env.RENDER_SERVICE_ID === STAGE_SERVICE && process.env.RENDER_EXTERNAL_URL === STAGE_ORIGIN) {
  const [{createStageVerificationApp,createStageSyncReaders}, {createStageShadowRuntime}, {createStageWmsDispatchExportReader},
    {createStageNightDispatchArchive}] = await Promise.all([
    import('./stageVerificationEntry.js'), import('./shadowCoverage/stageArchive.js'), import('./opsmapWmsDispatchExport.js'),
    import('./stageNightDispatchArchive.js')
  ]);
  const {env, readDirectory, configured} = createStageShadowRuntime(process.env);
  // Keep the archive reader credential out of the general app environment.
  const syncReaders = createStageSyncReaders({env:process.env});
  const readWmsExport = createStageWmsDispatchExportReader({env:process.env});
  const stageNightArchive=createStageNightDispatchArchive({env:process.env,stageReadOnly:true});
  console.info(JSON.stringify({component:'stage-wms-export-config', ...readWmsExport.configuration}));
  const app = createStageVerificationApp({env,syncReaders,readWmsExport,stageNightArchive,readShadowDirectory:configured ? readDirectory : undefined});
  app.listen(Number(process.env.PORT || 10000), '0.0.0.0', () => {
    console.info(JSON.stringify({component:'opsmap-stage-listening',processUptimeMs:Math.round(process.uptime()*1000)}));
    app.emit('opsmap-stage-listening');
  });
} else {
  await import('./server.js');
}
