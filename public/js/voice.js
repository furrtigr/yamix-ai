// Yamix AI — Plain Voice Dictation + TTS Engine
//   - Standard dictation: tap mic → speak → text appears in the composer → done
//   - Split finalized vs interim live transcript (zero flicker, crisp dimming)
//   - Android Chrome duplicate-phrase guard + smart punctuation voice commands (RU/EN)
//   - Pause/Resume, Wake Lock, MediaRecorder clip fallback when SpeechRecognition is missing

const LANGS = [
  { code: 'ru-RU', label: 'RU' },
  { code: 'en-US', label: 'EN' },
];

const getSpeechRecognition = () =>
  window.SpeechRecognition || window.webkitSpeechRecognition || null;

// Low false-positive voice punctuation commands (RU & EN)
// Uses horizontal whitespace [ \t]* so commands never swallow an adjacent \n from "new line".
const VOICE_COMMANDS = [
  [/[ \t]*(?:новый абзац|new paragraph)[ \t]*/gi, '\n\n'],
  [/[ \t]*(?:новая строка|с новой строки|new line)[ \t]*/gi, '\n'],
  [/[ \t]*(?:вопросительный знак|question mark)[ \t]*/gi, '? '],
  [/[ \t]*(?:восклицательный знак|exclamation (?:mark|point))[ \t]*/gi, '! '],
  [/[ \t]*(?:точка с запятой|semicolon)[ \t]*/gi, '; '],
  [/[ \t]*(?:многоточие|ellipsis)[ \t]*/gi, '… '],
  [/[ \t]*(?:двоеточие)[ \t]*/gi, ': '],
  [/[ \t]*(?:запятая)[ \t]*/gi, ', '],
  [/[ \t]+(?:поставь точку|конец предложения)[ \t]*/gi, '. '],
];

export function smartFormat(text) {
  if (!text) return '';
  let out = String(text);
  for (const [re, rep] of VOICE_COMMANDS) {
    out = out.replace(re, rep);
  }
  out = out
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]+([,.!?;:…])/g, '$1')
    .replace(/([,.!?;:…])([^\s\d\n…,.!?;:])/g, '$1 $2')
    .trim();
  if (!out) return '';
  out = out.charAt(0).toUpperCase() + out.slice(1);
  // Capitalize after sentence endings & newlines
  out = out.replace(/([.!?…]\s+|\n+)([a-zа-яё])/gi, (_, sep, ch) => sep + ch.toUpperCase());
  return out;
}

/** Deduplicate overlapping tail/head words emitted by mobile Chrome after auto-restart */
function mergeWithoutOverlap(existing, incoming) {
  const a = existing.trim();
  const b = incoming.trim();
  if (!a) return b;
  if (!b) return a;
  if (a.toLowerCase().endsWith(b.toLowerCase())) return a;

  const aWords = a.split(/\s+/);
  const bWords = b.split(/\s+/);
  const maxCheck = Math.min(8, aWords.length, bWords.length);
  for (let len = maxCheck; len >= 1; len--) {
    const tail = aWords.slice(-len).join(' ').toLowerCase();
    const head = bWords.slice(0, len).join(' ').toLowerCase();
    if (tail === head) {
      const rest = bWords.slice(len).join(' ');
      return rest ? `${a} ${rest}` : a;
    }
  }
  return `${a} ${b}`;
}

export function formatDuration(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function haptic(pattern = 10) {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // ignore unsupported platforms
  }
}

// ---------------------------------------------------------------------------
// Zero-cost client-side Text-to-Speech (Web Speech Synthesis)
// ---------------------------------------------------------------------------
let currentSpeakId = null;

export function stripMarkdownForSpeech(md = '') {
  return String(md)
    .replace(/```[\s\S]*?```/g, ' блок кода. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function speakText(id, text, onEnd) {
  if (!('speechSynthesis' in window)) return false;
  const synth = window.speechSynthesis;
  if (currentSpeakId === id && synth.speaking) {
    synth.cancel();
    currentSpeakId = null;
    onEnd?.();
    return false;
  }
  synth.cancel();
  const clean = stripMarkdownForSpeech(text);
  if (!clean) return false;

  const utt = new SpeechSynthesisUtterance(clean);
  const hasCyrillic = /[а-яё]/i.test(clean);
  utt.lang = hasCyrillic ? 'ru-RU' : 'en-US';
  utt.rate = 1.03;

  const voices = synth.getVoices?.() || [];
  const preferred = voices.find((v) => v.lang?.toLowerCase().startsWith(hasCyrillic ? 'ru' : 'en'));
  if (preferred) utt.voice = preferred;

  currentSpeakId = id;
  utt.onend = () => {
    if (currentSpeakId === id) currentSpeakId = null;
    onEnd?.();
  };
  utt.onerror = () => {
    if (currentSpeakId === id) currentSpeakId = null;
    onEnd?.();
  };
  synth.speak(utt);
  return true;
}

export function stopSpeaking() {
  if ('speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
  currentSpeakId = null;
}

export function getSpeakingId() {
  return currentSpeakId;
}

// ---------------------------------------------------------------------------
// Voice Controller — plain dictation (SpeechRecognition + MediaRecorder fallback)
// ---------------------------------------------------------------------------
export function createVoiceController(callbacks) {
  let langIdx = Math.max(0, Math.min(LANGS.length - 1, callbacks.initialLangIdx || 0));
  let active = false;
  let paused = false;
  let useRecorderFallback = false;

  let baseDraft = '';
  let finalText = '';
  let interimText = '';

  let recognition = null;
  let restartTimer = null;
  let timerId = null;
  let startedAt = 0;
  let pausedAt = 0;
  let totalPausedMs = 0;
  let wakeLock = null;
  let lastResultAt = 0;
  let stopping = false;

  let stream = null;
  let recorder = null;
  let recChunks = [];

  function currentLang() {
    return LANGS[langIdx];
  }

  function isSpeakingNow() {
    return active && !paused && !useRecorderFallback && performance.now() - lastResultAt < 1200;
  }

  function formattedParts() {
    const f = smartFormat(finalText);
    const it = interimText.replace(/\s+/g, ' ').trim();
    const combinedSpoken = smartFormat([finalText, interimText].filter(Boolean).join(' '));
    let fullText = combinedSpoken;
    if (baseDraft) {
      if (!combinedSpoken) fullText = baseDraft;
      else {
        const sep = /\s$/.test(baseDraft) ? '' : ' ';
        fullText = `${baseDraft}${sep}${combinedSpoken}`;
      }
    }
    return { finalPart: f, interimPart: it, draft: combinedSpoken, fullText };
  }

  function emitTranscript() {
    const parts = formattedParts();
    callbacks.onTranscript?.({
      ...parts,
      isInterim: Boolean(parts.interimPart),
      isSpeaking: isSpeakingNow(),
    });
  }

  function emitState(extra = {}) {
    const elapsedSec = active
      ? Math.max(0, ((paused ? pausedAt : performance.now()) - startedAt - totalPausedMs) / 1000)
      : 0;
    callbacks.onStateChange?.({
      active,
      mode: active ? 'inline' : null,
      paused,
      isSpeaking: isSpeakingNow(),
      isFallback: useRecorderFallback,
      elapsedSec,
      langLabel: currentLang().label,
      ...extra,
    });
  }

  async function requestWakeLock() {
    try {
      if (navigator.wakeLock?.request && !document.hidden) {
        wakeLock = await navigator.wakeLock.request('screen');
        wakeLock.addEventListener?.('release', () => {
          wakeLock = null;
        });
      }
    } catch {
      // optional feature
    }
  }

  function releaseWakeLock() {
    try {
      wakeLock?.release?.();
    } catch {
      // ignore
    }
    wakeLock = null;
  }

  async function openMicStream() {
    if (!navigator.mediaDevices?.getUserMedia) return null;
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      stream = s;
      return s;
    } catch (err) {
      if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
        callbacks.onHint?.('Доступ к микрофону запрещён. Разрешите его в настройках браузера.');
      }
      return null;
    }
  }

  function detachRecognition() {
    if (!recognition) return;
    recognition.onresult = null;
    recognition.onerror = null;
    recognition.onend = null;
    const rec = recognition;
    recognition = null;
    try {
      rec.stop();
    } catch {
      // already stopped
    }
  }

  function startSpeechRecognition() {
    const SR = getSpeechRecognition();
    if (!SR || !active || paused || useRecorderFallback || stopping) return;

    try {
      recognition = new SR();
    } catch {
      useRecorderFallback = true;
      startFallbackRecorder();
      return;
    }

    recognition.lang = currentLang().code;
    recognition.interimResults = true;
    recognition.continuous = true;
    recognition.maxAlternatives = 1;

    recognition.onresult = (event) => {
      lastResultAt = performance.now();
      let chunkFinal = '';
      let chunkInterim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const t = res[0]?.transcript || '';
        if (res.isFinal) chunkFinal += `${t} `;
        else chunkInterim += t;
      }
      if (chunkFinal.trim()) {
        finalText = mergeWithoutOverlap(finalText, chunkFinal);
      }
      interimText = chunkInterim.trim();
      emitTranscript();
      emitState();
    };

    recognition.onerror = (event) => {
      if (event.error === 'aborted' || event.error === 'no-speech') return;
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        callbacks.onHint?.('Нет доступа к микрофону — разрешите доступ в браузере.');
        stop({ action: 'cancel' });
        return;
      }
      if (event.error === 'language-not-supported') {
        callbacks.onToast?.(`Язык ${currentLang().label} не поддерживается браузером`);
      }
      if (event.error === 'network' && !useRecorderFallback) {
        callbacks.onHint?.('Распознавание недоступно без сети — переключаюсь на запись аудио.');
        useRecorderFallback = true;
        emitState({ message: 'Запись голоса…' });
        detachRecognition();
        openMicStream().then((s) => {
          if (s && active) startFallbackRecorder();
        });
      }
    };

    recognition.onend = () => {
      recognition = null;
      if (!active || paused || useRecorderFallback || stopping) return;
      clearTimeout(restartTimer);
      restartTimer = setTimeout(() => {
        if (active && !paused && !useRecorderFallback && !stopping) {
          startSpeechRecognition();
        }
      }, 150);
    };

    try {
      recognition.start();
    } catch {
      // ignore if already started
    }
  }

  function startFallbackRecorder() {
    if (!stream || typeof MediaRecorder === 'undefined') return;
    try {
      const mimeType = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
      ].find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recChunks = [];
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) recChunks.push(e.data);
      };
      recorder.start(250);
      emitState({ message: 'Запись голоса…' });
    } catch {
      callbacks.onHint?.('Голосовой ввод не поддерживается в этом браузере.');
    }
  }

  function teardownMedia() {
    clearTimeout(restartTimer);
    clearInterval(timerId);
    releaseWakeLock();

    detachRecognition();

    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
  }

  async function start() {
    if (active) return;

    stopSpeaking();
    haptic(12);
    active = true;
    stopping = false;
    paused = false;
    finalText = '';
    interimText = '';
    lastResultAt = 0;
    baseDraft = callbacks.getInitialDraft?.() || '';
    useRecorderFallback = !getSpeechRecognition();
    startedAt = performance.now();
    totalPausedMs = 0;
    pausedAt = 0;
    callbacks.onHint?.('');

    emitState({ message: useRecorderFallback ? 'Запись голоса…' : 'Слушаю…' });
    emitTranscript();

    requestWakeLock();
    timerId = setInterval(() => emitState(), 250);

    if (useRecorderFallback) {
      const micStream = await openMicStream();
      if (!active) {
        teardownMedia();
        return;
      }
      if (!micStream) {
        callbacks.onHint?.('Микрофон недоступен — проверьте разрешение в браузере.');
        stop({ action: 'cancel' });
        return;
      }
      startFallbackRecorder();
    } else {
      startSpeechRecognition();
    }
    emitState();
  }

  function togglePause() {
    if (!active) return;
    haptic(8);
    paused = !paused;
    if (paused) {
      pausedAt = performance.now();
      detachRecognition();
      if (recorder && recorder.state === 'recording') {
        try {
          recorder.pause();
        } catch {
          // ignore
        }
      }
      emitState({ message: 'Пауза' });
    } else {
      totalPausedMs += performance.now() - pausedAt;
      pausedAt = 0;
      if (useRecorderFallback) {
        if (recorder && recorder.state === 'paused') {
          try {
            recorder.resume();
          } catch {
            // ignore
          }
        }
      } else {
        startSpeechRecognition();
      }
      emitState({ message: useRecorderFallback ? 'Запись голоса…' : 'Слушаю…' });
    }
  }

  function cycleLang() {
    langIdx = (langIdx + 1) % LANGS.length;
    callbacks.onLangChange?.(langIdx);
    haptic(6);
    emitState();
    callbacks.onToast?.(`Язык голоса: ${currentLang().label}`);
    if (active && !paused && !useRecorderFallback) {
      detachRecognition();
      setTimeout(() => {
        if (active && !paused && !useRecorderFallback && !stopping) {
          startSpeechRecognition();
        }
      }, 140);
    }
  }

  /**
   * Stops voice input.
   * action: 'insert' (keep text in composer) | 'cancel' (discard) | 'send' (commit & send)
   */
  function stop({ action = 'insert', commit } = {}) {
    if (!active) return;
    const resolvedAction = commit === false ? 'cancel' : action;
    haptic(resolvedAction === 'send' ? [8, 22, 12] : resolvedAction === 'insert' ? 10 : 6);

    const elapsedSec = Math.max(
      0,
      ((paused ? pausedAt : performance.now()) - startedAt - totalPausedMs) / 1000
    );
    const savedRecorder = recorder;
    const wasFallback = useRecorderFallback;
    const parts = formattedParts();
    const savedBase = baseDraft;

    stopping = true;
    active = false;
    recorder = null;

    if (wasFallback && savedRecorder && savedRecorder.state !== 'inactive') {
      const mimeType = savedRecorder.mimeType || 'audio/webm';
      savedRecorder.onstop = () => {
        if (resolvedAction !== 'cancel' && recChunks.length > 0) {
          const blob = new Blob(recChunks, { type: mimeType });
          callbacks.onAudioClip?.({
            blob,
            mimeType,
            durationSec: elapsedSec,
            autoSend: resolvedAction === 'send',
          });
        }
        recChunks = [];
      };
      try {
        savedRecorder.stop();
      } catch {
        // ignore
      }
      callbacks.onHint?.('');
    } else if (!wasFallback) {
      if (resolvedAction === 'cancel') {
        callbacks.onDone?.({ action: 'cancel', fullText: savedBase });
      } else {
        callbacks.onDone?.({ action: resolvedAction, fullText: parts.fullText });
      }
    }

    teardownMedia();
    paused = false;
    pausedAt = 0;
    totalPausedMs = 0;
    finalText = '';
    interimText = '';
    emitState({ elapsedSec: 0, message: '' });
  }

  return {
    start,
    stop,
    togglePause,
    cycleLang,
    isActive: () => active,
    formatDuration,
  };
}
