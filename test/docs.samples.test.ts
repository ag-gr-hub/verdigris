// Every code sample the docs mark as runnable (```sh runnable) runs against a throwaway
// store and prints what its expect="…" attribute lists.
import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore: plain JavaScript module without type declarations
import { docFiles, findSamples, runSample } from '../scripts/site/samples.mjs';

const samples = findSamples(docFiles());

test('the docs mark samples as runnable', () => {
  assert.ok(samples.length >= 20, `${samples.length} runnable samples`);
});

for (const sample of samples) {
  test(`sample at ${sample.file}:${sample.line} runs`, () => {
    const r = runSample(sample);
    assert.ok(r.ok, `exit ${r.status}\n${(r.stdout + r.stderr).split('\n').slice(-20).join('\n')}`);
  });
}
