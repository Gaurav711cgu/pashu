'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createSyntheticPngBase64 } = require('../e2e/_helpers');
const { evaluate } = require('../../scripts/evaluate-photo-model');

test('evaluates held-out photos and rejects overlapping farms or duplicate images', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'photo-model-eval-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const manifest = path.join(directory, 'labels.json');
  const records = ['train', 'test'].map((split, index) => ({
    image: index + '.png', farmGroup: 'farm-' + index, split, consented: true, expected: 'no_clear_finding',
  }));
  for (const [index, row] of records.entries()) {
    const image = createSyntheticPngBase64({ r: index * 20 }).split(',')[1];
    await fs.writeFile(path.join(directory, row.image), Buffer.from(image, 'base64'));
  }
  const save = () => fs.writeFile(manifest, JSON.stringify(records));
  await save();
  let calls = 0;
  const predict = async () => {
    calls++;
    return { status: 'reviewed', observationCode: 'no_clear_finding' };
  };
  const report = await evaluate(manifest, 'test-model', predict);
  assert.equal(calls, 1);
  assert.equal(report.accuracy, 1);
  assert.equal(report.perLabel.no_clear_finding.correct, 1);

  records[1].farmGroup = records[0].farmGroup;
  await save();
  await assert.rejects(evaluate(manifest, 'test-model', predict), /other split/);
  records[1].farmGroup = 'farm-1';
  records[1].image = records[0].image;
  await save();
  await assert.rejects(evaluate(manifest, 'test-model', predict), /duplicates/);
  assert.equal(calls, 1);
});
