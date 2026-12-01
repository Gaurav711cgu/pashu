/* Pashu Mitra — ADD-ONLY voice and animal-sound accessibility layer.
 * This file does not replace existing handlers or language logic.
 * H6 fix: does NOT create a free-floating .pm-voice-controls div over buttons.
 * Instead it mounts inside .pm-accessibility-dock (created in index.html).
 */
(function () {
  'use strict';

  const ANIMAL_SOUND_FILES = {
    cow: 'audio/animals/cow.mp3',
    buffalo: 'audio/animals/buffalo.mp3',
    goat: 'audio/animals/goat.mp3',
    sheep: 'audio/animals/sheep.mp3',
    pig: 'audio/animals/pig.mp3',
    poultry: 'audio/animals/hen.mp3',
    hen: 'audio/animals/hen.mp3'
  };

  const SPEECH_LANGS = {
    en: 'en-IN',
    hi: 'hi-IN',
    or: 'or-IN',
    mr: 'mr-IN'
  };

  const VOICE_I18N = {
    en: {
      readAloud: '🔊 Read Aloud',
      stopReading: '⏹ Stop',
      speakerLabel: 'Read this instruction aloud',
      animalSoundLabel: 'Play animal sound'
    },
    hi: {
      readAloud: '🔊 सुनें',
      stopReading: '⏹ रोकें',
      speakerLabel: 'इस निर्देश को आवाज़ में सुनें',
      animalSoundLabel: 'पशु की आवाज़ चलाएँ'
    },
    or: {
      readAloud: '🔊 ଶୁଣନ୍ତୁ',
      stopReading: '⏹ ବନ୍ଦ କରନ୍ତୁ',
      speakerLabel: 'ଏହି ନିର୍ଦ୍ଦେଶକୁ ଶୁଣନ୍ତୁ',
      animalSoundLabel: 'ପଶୁର ଶବ୍ଦ ଚଲାନ୍ତୁ'
    },
    mr: {
      readAloud: '🔊 ऐका',
      stopReading: '⏹ थांबवा',
      speakerLabel: 'हा निर्देश मोठ्याने ऐका',
      animalSoundLabel: 'पशूचा आवाज वाजवा'
    }
  };

  const SPEAK_KEYS = new Set([
    'stepWhichAnimal', 'stepWhatSymptoms', 'selectAllApply', 'otherDescribe', 'otherDescribeHint',
    'stepHowLong', 'stepAddPhoto', 'stepWhere', 'reviewSubmit', 'resultTitle', 'possibleCondition',
    'symptomsDetected', 'immediatePrecautions', 'vetRecommended', 'monitorHome', 'disclaimer',
    'medicineWarning', 'dewormingTitle', 'dewormingText', 'fmdTitle', 'fmdText', 'woundTitle',
    'woundText', 'medSectionCommon', 'medSectionSchedule', 'medSectionFeeding', 'emergencyTitle',
    'alertsTitle', 'findVetTitle', 'myReportsTitle', 'ivrText'
  ]);

  let lastAnimalSound = null;
  // H6: controls are buttons inside the dock, not a separate overlay widget.
  let dockReadBtn = null;
  let dockIntakeBtn = null;
  let isSpeaking = false;

  function getSpeechLanguage() {
    const lang = (typeof currentLang !== 'undefined' && currentLang) || localStorage.getItem('pm_lang') || 'en';
    return SPEECH_LANGS[lang] || SPEECH_LANGS.en;
  }

  function getVoiceText(key, fallback) {
    const lang = (typeof currentLang !== 'undefined' && currentLang) || 'en';
    return (VOICE_I18N[lang] && VOICE_I18N[lang][key]) || VOICE_I18N.en[key] || fallback || key;
  }

  function setSpeaking(flag) {
    isSpeaking = flag;
    const dock = document.getElementById('pm-accessibility-dock');
    if (dock) {
      dock.classList.toggle('pm-voice-speaking', flag);
    }
    updateDockLabels();
  }

  function speakText(text) {
    if (!text || !('speechSynthesis' in window)) return false;
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(String(text).replace(/\s+/g, ' ').trim());
      utterance.lang = getSpeechLanguage();
      const voices = window.speechSynthesis.getVoices();
      if (utterance.lang === 'or-IN' && !voices.some(voice => /^or(?:-|$)/i.test(voice.lang))) {
        utterance.lang = 'hi-IN';
        if (typeof toast === 'function' && typeof t === 'function') toast(t('odiaVoiceFallback'));
      }
      utterance.rate = 0.9;
      utterance.pitch = 1;
      utterance.onstart = function () { setSpeaking(true); };
      utterance.onend = function () { setSpeaking(false); };
      utterance.onerror = function () { setSpeaking(false); };
      window.speechSynthesis.speak(utterance);
      return true;
    } catch (e) {
      setSpeaking(false);
      return false;
    }
  }

  function stopSpeaking() {
    try { if ('speechSynthesis' in window) window.speechSynthesis.cancel(); } catch (e) {}
    setSpeaking(false);
  }

  function isVisible(el) {
    if (!el || el.hidden) return false;
    const style = window.getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden' && el.getClientRects().length > 0;
  }

  function cleanSpeechText(el) {
    const clone = el.cloneNode(true);
    clone.querySelectorAll('button,[aria-hidden="true"],input,select,textarea').forEach(function (n) { n.remove(); });
    return clone.textContent.replace(/\s+/g, ' ').trim();
  }

  function speakCurrentScreen() {
    const activeView = document.querySelector('.view.active') || document.body;
    const items = Array.from(activeView.querySelectorAll('[data-speak]')).filter(isVisible);
    const unique = [];
    const seen = new Set();
    items.forEach(function (el) {
      const text = cleanSpeechText(el);
      if (text && !seen.has(text)) { seen.add(text); unique.push(text); }
    });
    return speakText(unique.join('. '));
  }

  // H6 fix: playAnimalSound uses stopPropagation on card click to avoid blocking selection.
  function playAnimalSound(animal) {
    const key = String(animal || '').toLowerCase();
    const src = ANIMAL_SOUND_FILES[key];
    if (!src) return;
    try {
      if (lastAnimalSound) {
        lastAnimalSound.pause();
        lastAnimalSound.currentTime = 0;
      }
      const audio = new Audio(src);
      audio.preload = 'auto';
      audio.volume = 0.85;
      lastAnimalSound = audio;
      const p = audio.play();
      if (p && typeof p.catch === 'function') p.catch(function () {});
    } catch (e) {}
  }

  // H6: Wire into existing #pm-accessibility-dock; do NOT append a floating widget to body.
  function mountIntoDock() {
    let dock = document.getElementById('pm-accessibility-dock');
    if (!dock) return;

    if (dock.dataset.pmVoiceMounted === '1') return;
    dock.dataset.pmVoiceMounted = '1';

    dockReadBtn = document.createElement('button');
    dockReadBtn.type = 'button';
    dockReadBtn.className = 'pm-dock-btn pm-dock-read';
    dockReadBtn.addEventListener('click', function () { if (isSpeaking) stopSpeaking(); else speakCurrentScreen(); });

    dockIntakeBtn = document.createElement('button');
    dockIntakeBtn.type = 'button';
    dockIntakeBtn.className = 'pm-dock-btn pm-dock-intake';
    dockIntakeBtn.textContent = '🎙️';
    dockIntakeBtn.addEventListener('click', function () {
      if (typeof openVoiceIntake === 'function') openVoiceIntake();
    });

    dock.appendChild(dockReadBtn);
    dock.appendChild(dockIntakeBtn);
  }

  function updateDockLabels() {
    if (dockReadBtn) {
      const label = getVoiceText(isSpeaking ? 'stopReading' : 'readAloud');
      const icon = isSpeaking ? '⏹' : '🔊';
      if (dockReadBtn.textContent !== icon) dockReadBtn.textContent = icon;
      dockReadBtn.title = label;
      dockReadBtn.setAttribute('aria-label', label);
    }
    if (dockIntakeBtn) {
      dockIntakeBtn.title = t('voiceAssistance');
      dockIntakeBtn.setAttribute('aria-label', t('voiceAssistance'));
    }
  }

  function decorateInstructions(root) {
    const nodes = (root || document).querySelectorAll ? (root || document).querySelectorAll('[data-i18n]') : [];
    nodes.forEach(function (el) {
      const key = el.getAttribute('data-i18n');
      if (!SPEAK_KEYS.has(key)) return;
      el.setAttribute('data-speak', '');
      if (el.nextElementSibling && el.nextElementSibling.classList.contains('pm-speaker-btn')) return;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pm-speaker-btn';
      btn.textContent = '🔊';
      btn.title = getVoiceText('speakerLabel');
      btn.setAttribute('aria-label', getVoiceText('speakerLabel'));
      btn.addEventListener('click', function (event) {
        event.preventDefault();
        event.stopPropagation();
        speakText(cleanSpeechText(el));
      });
      el.insertAdjacentElement('afterend', btn);
    });
  }

  // H6 fix: animal card sound doesn't block card selection (stopPropagation on sound btn only,
  // not on card itself; card selection fires normally).
  function decorateAnimalCards(root) {
    const scope = root || document;
    scope.querySelectorAll('[onclick*="selectAnimal("]').forEach(function (card) {
      if (card.getAttribute('data-pm-animal-sound-bound') === '1') return;
      const match = card.getAttribute('onclick').match(/selectAnimal\(['"]([\w]+)['"]\)/);
      if (!match) return;
      const animalKey = match[1];
      card.setAttribute('data-pm-animal-sound-bound', '1');

      // Keep the preview button separate so each action has its own focus target.
      const soundBtn = document.createElement('button');
      soundBtn.type = 'button';
      soundBtn.className = 'pm-animal-sound-btn';
      soundBtn.textContent = '🔈';
      soundBtn.title = getVoiceText('animalSoundLabel');
      soundBtn.setAttribute('aria-label', getVoiceText('animalSoundLabel'));
      soundBtn.addEventListener('click', function (evt) {
        evt.preventDefault();
        evt.stopPropagation(); // H6: don't fire card selection when tapping sound btn
        playAnimalSound(animalKey);
      });
      card.insertAdjacentElement('afterend', soundBtn);
    });
  }

  function decorate() {
    mountIntoDock();
    decorateInstructions(document);
    decorateAnimalCards(document);
    updateDockLabels();
  }

  // Expose globals for use from app.js / map.js
  window.playAnimalSound = playAnimalSound;
  window.speakText = speakText;
  window.speakCurrentScreen = speakCurrentScreen;
  window.stopSpeaking = stopSpeaking;
  window.getSpeechLanguage = getSpeechLanguage;

  document.addEventListener('DOMContentLoaded', decorate);

  // Re-decorate when DOM mutates (dynamic step injection)
  let decorateTimer = null;
  const observer = new MutationObserver(function (mutations) {
    let added = false;
    mutations.forEach(function (m) { if (m.addedNodes && m.addedNodes.length) added = true; });
    if (added) {
      clearTimeout(decorateTimer);
      decorateTimer = setTimeout(function () { decorate(); }, 120);
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });

  // Re-label when language changes
  document.addEventListener('change', function (event) {
    if (event.target && event.target.matches('.lang-switch select')) {
      window.setTimeout(function () { updateDockLabels(); decorateInstructions(document); }, 0);
    }
  }, false);
})();
