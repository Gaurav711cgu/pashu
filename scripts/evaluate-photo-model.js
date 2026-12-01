'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { reviewPhoto, observationCodes } = require('../ai/farmerPhoto');
const { validateImageDataUrl } = require('../lib/validators');

const imageTypes = new Map([['.jpg', 'jpeg'], ['.jpeg', 'jpeg'], ['.png', 'png'], ['.webp', 'webp']]);

async function loadDataset(manifest) {
  const datasetDirectory = await fs.realpath(path.dirname(path.resolve(manifest)));
  const records = JSON.parse(await fs.readFile(manifest, 'utf8'));
  if (!Array.isArray(records) || !records.length) throw new Error('Expected a nonempty JSON array.');
  const groups = new Map();
  const hashes = new Set();
  const cases = [];

  for (const [index, row] of records.entries()) {
    const line = 'Record ' + (index + 1);
    if (!row || row.consented !== true || !['train', 'test'].includes(row.split) ||
        typeof row.farmGroup !== 'string' || !row.farmGroup.trim() ||
        typeof row.image !== 'string' || path.isAbsolute(row.image) ||
        !observationCodes.includes(row.expected)) {
      throw new Error(line + ' requires a consented image, farm group, split, and supported observation label.');
    }
    const group = row.farmGroup.trim();
    if (groups.has(group) && groups.get(group) !== row.split) {
      throw new Error(line + ' uses a farm group already assigned to the other split.');
    }
    groups.set(group, row.split);

    const filename = await fs.realpath(path.join(datasetDirectory, row.image));
    if (path.relative(datasetDirectory, filename).split(path.sep)[0] === '..') {
      throw new Error(line + ' refers to an image outside the dataset directory.');
    }
    const type = imageTypes.get(path.extname(filename).toLowerCase());
    const stat = await fs.stat(filename);
    if (!type || !stat.isFile() || stat.size > 2 * 1024 * 1024) {
      throw new Error(line + ' requires a JPEG, PNG, or WebP file up to 2 MB.');
    }
    const bytes = await fs.readFile(filename);
    const hash = createHash('sha256').update(bytes).digest('hex');
    if (hashes.has(hash)) throw new Error(line + ' duplicates another image.');
    hashes.add(hash);
    const photo = validateImageDataUrl('data:image/' + type + ';base64,' + bytes.toString('base64'));
    if (!photo.ok) throw new Error(line + ' has invalid image data.');
    if (row.split === 'test') cases.push({ filename, expected: row.expected });
  }
  if (!cases.length) throw new Error('The manifest must include held-out test cases.');
  return cases;
}

async function evaluate(manifest, model, predict = reviewPhoto) {
  const cases = await loadDataset(manifest);
  const perLabel = Object.fromEntries(observationCodes.map(code => [code, { total: 0, correct: 0, predicted: {} }]));
  let unavailable = 0;
  let correct = 0;
  for (const { filename, expected } of cases) {
    const result = await predict({ buffer: await fs.readFile(filename) }, { baseURL: 'http://127.0.0.1:11434', model });
    const prediction = result.status === 'reviewed' && observationCodes.includes(result.observationCode)
      ? result.observationCode : 'unavailable';
    const counts = perLabel[expected];
    counts.total++;
    counts.predicted[prediction] = (counts.predicted[prediction] || 0) + 1;
    if (prediction === expected) {
      counts.correct++;
      correct++;
    } else if (prediction === 'unavailable') {
      unavailable++;
    }
  }
  return { model, total: cases.length, correct, accuracy: correct / cases.length, unavailable, perLabel };
}

if (require.main === module) {
  const [, , manifest, model = 'gemma3:4b'] = process.argv;
  if (!manifest || !/^[\w.-]+(?::[\w.-]+)?$/.test(model) || /cloud/i.test(model)) {
    console.error('Usage: node scripts/evaluate-photo-model.js path/to/labels.json [local-model]');
    process.exitCode = 1;
  } else {
    evaluate(manifest, model).then(report => {
      console.log(JSON.stringify(report, null, 2));
      if (report.unavailable === report.total) process.exitCode = 1;
    }).catch(error => {
      console.error(error.message);
      process.exitCode = 1;
    });
  }
}

module.exports = { loadDataset, evaluate };
