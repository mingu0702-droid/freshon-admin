import test from 'node:test';
import assert from 'node:assert/strict';
import {createStageDeliveryAdminPhotoSession, STAGE_DELIVERY_ORIGIN} from '../src/opsmapStageDeliveryAdminSession.js';
const approvedDetail = new URL('/api/bali/task/12345', STAGE_DELIVERY_ORIGIN);

test('cancelled callers do not cancel a shared login with another waiter, and bearer credentials stay scoped', async () => {
  let completeLogin;
  let started = 0;
  const session = createStageDeliveryAdminPhotoSession({id:'fixture-user', password:'fixture-pass', fetchImpl:async (input, options) => {
    if (options.method === 'POST') {
      started++;
      return new Promise(resolve => { completeLogin = () => resolve(Response.json({data:{accessToken:'fixture-token'}})); });
    }
    assert.equal(input.origin, STAGE_DELIVERY_ORIGIN);
    assert.equal(options.headers.Authorization, 'Bearer fixture-token');
    return Response.json({ok:true});
  }});
  const controller = new AbortController();
  const first = session.prepareSession({signal:controller.signal});
  const second = session.prepareSession();
  await Promise.resolve();
  controller.abort();
  await assert.rejects(first, {code:'PHOTO_TIMEOUT'});
  completeLogin();
  assert.equal(await second, undefined);
  assert.equal(started, 1);
  assert.equal((await session.read(approvedDetail)).status, 200);
  await assert.rejects(session.read(new URL('https://static.chabyulhwa.com/image.png')), {code:'INVALID_PHOTO_REQUEST'});
});

// The Delivery Admin session remains shared with dated delivery and driver history.
// Exercise it directly now that the photo HTTP endpoints no longer exist.
for (const [responses, expectedLogins] of [[[401, 200], 2], [[401, 401], 2], [[403], 1], [[503], 1]]) {
  test('shared source session retry bounds for ' + responses.join(' -> '), async () => {
    let logins = 0, reads = 0;
    const session = createStageDeliveryAdminPhotoSession({id:'fixture', password:'fixture', fetchImpl:async (input, opts) => {
      assert.equal(opts.cache, 'no-store');
      if (opts.method === 'POST') {
        assert.equal(opts.redirect, 'manual');
        return Response.json({data:{accessToken:'fixture-token-' + ++logins}});
      }
      assert.equal(input.href, approvedDetail.href);
      assert.equal(opts.headers.Authorization, 'Bearer fixture-token-' + logins);
      return new Response(null, {status:responses[reads++]});
    }});
    assert.equal((await session.read(approvedDetail)).status, responses.at(-1));
    assert.equal(reads, responses.length);
    assert.equal(logins, expectedLogins);
  });
}
