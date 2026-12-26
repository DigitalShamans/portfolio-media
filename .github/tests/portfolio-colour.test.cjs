'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { measure, passes } = require('../scripts/portfolio-colour.cjs');
const patch = (r,g,b,n=1024) => Uint8Array.from({length:4*n},(_,i)=>[r,g,b,255][i%4]);

test('matches retain the approved colour including an intentional cast', () => {
  const ref = patch(55,85,50);
  const proof = measure(ref,ref);
  assert.ok(passes(proof));
  assert.deepEqual(proof.residualCbCr,[0,0]);
  assert.deepEqual(measure(ref),proof.reference);
});

test('one code of green drift fails and calls for positive Cb and Cr correction', () => {
  const ref = patch(45,45,45);
  const proof = measure(patch(45,46,45),ref);
  assert.equal(passes(proof),false);
  assert.ok(proof.decoded.a < proof.reference.a);
  assert.ok(proof.residualCbCr.every(v=>v<0));
  assert.equal(proof.neutral.pixels,1024);
  assert.equal(proof.shadow.pixels,1024);
  assert.deepEqual(proof.neutral.residualCbCr, proof.residualCbCr);
  assert.deepEqual(proof.shadow.residualCbCr, proof.residualCbCr);
  assert.equal(passes(measure(patch(45,44,45),ref)),false);
  assert.equal(passes(measure(patch(45,45,46),ref)),false);
});

test('full-frame cancellation cannot hide a local shadow cast', () => {
  const ref = Uint8Array.of(...patch(45,45,45),...patch(175,175,175,4096));
  const decoded = Uint8Array.of(...patch(45,46,45),...patch(175,175,175,4096));
  const proof = measure(decoded,ref);
  assert.ok(Math.abs(proof.decoded.a-proof.reference.a)<0.20);
  assert.ok(proof.shadow.residualCbCr.every((v,i)=>v < proof.residualCbCr[i]));
  assert.equal(passes(proof),false);
  assert.throws(()=>measure(patch(45,46,45),ref));
});
