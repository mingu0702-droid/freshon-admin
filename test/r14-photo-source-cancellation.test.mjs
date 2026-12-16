import test from 'node:test';
import assert from 'node:assert/strict';
import {createOperationalPhotoMetadataReader} from '../src/opsmapOperationalPhotos.js';

test('cancelled metadata stops its caller even if an injected reader never settles',async()=>{
 const controller=new AbortController();
 const read=createOperationalPhotoMetadataReader({readTaskRows:()=>new Promise(()=>{})});
 const pending=read({customerCode:'S990001',date:'2026-11-04'},{signal:controller.signal});
 controller.abort();await assert.rejects(pending,{code:'PHOTO_TIMEOUT'});
});
