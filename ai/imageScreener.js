'use strict';

// The upload validator checks size, type, and file signature before screening.
function screenImage({ mime, bytes }) {
  return {
    passed: true,
    qualityOk: true,
    quality: 'format_checked',
    issues: [],
    mime,
    bytes,
    note: 'Image format accepted. Check that the animal and affected area are visible.',
    provenance: {
      mode: 'local_model',
      engine: 'Image format check',
      disclaimer: 'Checks file format only. Brightness, sharpness, and clinical findings require review.',
    },
  };
}

module.exports = { screenImage };
