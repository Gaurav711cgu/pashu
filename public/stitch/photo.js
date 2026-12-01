'use strict';

(async () => {
  if (!await stitchReady) return;
  const key = 'pm_stitch_report';
  const current = () => {
    const previous = JSON.parse(sessionStorage.getItem(key) || '{}');
    return previous.ownerId === Auth.user.id ? previous : { ownerId: Auth.user.id };
  };
  const el = id => document.getElementById(id);
  const status = el('attachment-status');
  let version = 0;
  const show = photo => {
    const preview = el('animal-preview');
    preview.hidden = !photo;
    el('remove-animal-photo').hidden = !photo;
    if (photo) preview.src = photo;
    else preview.removeAttribute('src');
    mountPhotoReview(el('care-review'), photo);
  };
  const save = photo => {
    sessionStorage.setItem(key, JSON.stringify({ ...current(), photoData: photo }));
    show(photo);
  };
  const choose = async input => {
    const file = input.files[0];
    if (!file) return;
    const sequence = ++version;
    const url = URL.createObjectURL(file);
    try {
      if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024) {
        throw new Error('Choose a JPEG, PNG, or WebP photo up to 10 MB.');
      }
      const image = new Image();
      image.src = url;
      await image.decode();
      if (sequence !== version) return;
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 960 / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
      save(canvas.toDataURL('image/jpeg', 0.78));
      status.textContent = 'Photo attached.';
    } catch (error) {
      if (sequence === version) status.textContent = error.message || 'Could not read this photo.';
    } finally {
      URL.revokeObjectURL(url);
      input.value = '';
    }
  };
  for (const [button, input] of [['btn-camera','animal-camera'],['btn-gallery','animal-file']]) {
    el(button).onclick = () => el(input).click();
    el(input).onchange = () => choose(el(input));
  }
  const clear = () => { version++; save(null); status.textContent = 'No photo attached.'; };
  el('remove-animal-photo').onclick = clear;
  document.querySelectorAll('a').forEach(anchor => {
    if (anchor.textContent.includes('Skip Photo')) anchor.addEventListener('click', clear);
  });
  show(current().photoData);
})();
