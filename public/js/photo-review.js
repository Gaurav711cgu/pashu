'use strict';

// A click consents to sharing this single photo. Keep results attached to that photo's panel.
function mountPhotoReview(panel, photoData) {
  panel.replaceChildren();
  if (!photoData) return;
  const notice = document.createElement('p');
  notice.textContent = 'Optional photo review sends this image to the app’s vision service. Choose a photo of the animal without people or personal details.';
  const action = document.createElement('button');
  action.type = 'button';
  action.className = 'btn btn-ghost min-h-[44px] p-space-sm rounded-lg bg-surface-container';
  action.textContent = 'Review this photo for care suggestions';
  const feedback = document.createElement('p');
  feedback.setAttribute('role', 'status');
  action.disabled = true;
  api('/health').then(({ photoReviewAvailable }) => {
    if (action.parentNode !== panel) return;
    if (photoReviewAvailable) action.disabled = false;
    else panel.replaceChildren('You can attach the photo for the veterinarian.');
  }).catch(() => {
    if (action.parentNode === panel) panel.replaceChildren('You can attach the photo for the veterinarian.');
  });
  action.onclick = async () => {
    action.disabled = true;
    feedback.textContent = 'Reviewing photo…';
    try {
      const result = await api('/ai/analyze-image', { method: 'POST', body: { photoData, shareForVision: true } });
      const review = result.visualReview;
      const source = review.status === 'reviewed' ? 'Photo model (' + review.model + ')' : '';
      feedback.textContent = [source, review.observation, review.care, review.message].filter(Boolean).join(' · ');
    } catch (error) {
      feedback.textContent = error.message || 'Photo review unavailable. You can still contact your veterinarian.';
    } finally {
      action.disabled = false;
    }
  };
  panel.append(notice, action, feedback);
}
