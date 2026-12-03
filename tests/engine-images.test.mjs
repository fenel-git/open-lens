import test from 'node:test';
import assert from 'node:assert/strict';
import * as main from '../main.ts';

// Malformed byte fixtures only: never rendered, saved as screenshots or included in output.
test('screenshot gate rejects signatures or dimension headers without complete image data', () => {
  assert.equal(typeof main.inspectScreenshot,'function','strict image validation must exist');
  assert.throws(() => main.inspectScreenshot(Buffer.from('not an image')), /PNG|JPEG|image/i);
  assert.throws(() => main.inspectScreenshot(Buffer.from('89504e470d0a1a0a','hex')), /PNG|truncat|incomplete/i);
  const pngHeaderOnly = Buffer.from('89504e470d0a1a0a0000000d49484452000003e8000003e8080600000000000000','hex');
  assert.throws(() => main.inspectScreenshot(pngHeaderOnly), /PNG|truncat|incomplete|CRC/i);
  const jpegNoScan = Buffer.from('ffd8ffc0000b0803e803e801011100ffd9','hex');
  assert.throws(() => main.inspectScreenshot(jpegNoScan), /JPEG|scan|incomplete/i);
  const jpegEmptySos = Buffer.from('ffd8ffc0000b0803e803e801011100ffda0002ffd9','hex');
  assert.throws(() => main.inspectScreenshot(jpegEmptySos), /JPEG|scan|incomplete/i);
  const jpegSosWithoutEntropy = Buffer.from('ffd8ffc0000b0803e803e801011100ffda0008010100003f00ffd9','hex');
  assert.throws(() => main.inspectScreenshot(jpegSosWithoutEntropy), /JPEG|scan|incomplete/i);
  assert.throws(() => main.inspectScreenshot(Buffer.alloc(512*1024+1)), /512|size|large|cap/i);
});
