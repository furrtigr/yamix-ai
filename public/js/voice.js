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

const SPEECH_RATES = [0.8, 1, 1.25, 1.5, 2];
let speechRate = 1;
let preferredVoiceURI = '';
let lastSpeakArgs = null;
const speechListeners = new Set();

export function getAvailableVoices() {
  if (!('speechSynthesis' in window)) return [];
  try {
    return (window.speechSynthesis.getVoices?.() || []).map((v) => ({
      uri: v.voiceURI,
      name: v.name,
      lang: v.lang,
      local: Boolean(v.localService),
    }));
  } catch {
    return [];
  }
}

export function setSpeechRate(nextRate) {
  const n = Number(nextRate);
  if (!Number.isFinite(n)) return speechRate;
  speechRate = Math.max(0.5, Math.min(2, n));
  if (currentSpeakId && lastSpeakArgs && 'speechSynthesis' in window) {
    const { id, text, onEnd } = lastSpeakArgs;
    stopSpeaking();
    speakText(id, text, onEnd);
  } else {
    notifySpeechState();
  }
  return speechRate;
}

export function getPreferredVoice() {
  return preferredVoiceURI;
}

export function setPreferredVoice(uri) {
  preferredVoiceURI = String(uri || '');
  return preferredVoiceURI;
}

function notifySpeechState() {
  const synth = 'speechSynthesis' in window ? window.speechSynthesis : null;
  const state = {
    active: Boolean(currentSpeakId),
    id: currentSpeakId,
    paused: Boolean(synth?.paused),
    rate: speechRate,
  };
  for (const fn of speechListeners) {
    try { fn(state); } catch { /* noop */ }
  }
}

export function onSpeechState(fn) {
  speechListeners.add(fn);
  return () => speechListeners.delete(fn);
}

export function getSpeechRate() {
  return speechRate;
}

export function cycleSpeechRate() {
  const idx = SPEECH_RATES.indexOf(speechRate);
  speechRate = SPEECH_RATES[(idx + 1) % SPEECH_RATES.length];
  if (currentSpeakId && lastSpeakArgs && 'speechSynthesis' in window) {
    const { id, text, onEnd } = lastSpeakArgs;
    stopSpeaking();
    speakText(id, text, onEnd);
  } else {
    notifySpeechState();
  }
  return speechRate;
}

export function toggleSpeechPause() {
  if (!('speechSynthesis' in window) || !currentSpeakId) return false;
  const synth = window.speechSynthesis;
  try {
    if (synth.paused) synth.resume();
    else synth.pause();
  } catch {
    // ignore
  }
  notifySpeechState();
  return synth.paused;
}

export function speakText(id, text, onEnd) {
  if (!('speechSynthesis' in window)) return false;
  const synth = window.speechSynthesis;
  if (currentSpeakId === id && synth.speaking) {
    synth.cancel();
    currentSpeakId = null;
    lastSpeakArgs = null;
    notifySpeechState();
    onEnd?.();
    return false;
  }
  synth.cancel();
  const clean = stripMarkdownForSpeech(text);
  if (!clean) return false;

  const utt = new SpeechSynthesisUtterance(clean);
  const hasCyrillic = /[а-яё]/i.test(clean);
  utt.lang = hasCyrillic ? 'ru-RU' : 'en-US';
  utt.rate = speechRate;

  const voices = synth.getVoices?.() || [];
  const chosen = preferredVoiceURI
    ? voices.find((v) => v.voiceURI === preferredVoiceURI)
    : null;
  const preferred = chosen || voices.find((v) => v.lang?.toLowerCase().startsWith(hasCyrillic ? 'ru' : 'en'));
  if (preferred) utt.voice = preferred;

  currentSpeakId = id;
  lastSpeakArgs = { id, text, onEnd };
  utt.onend = () => {
    if (currentSpeakId === id) {
      currentSpeakId = null;
      lastSpeakArgs = null;
      notifySpeechState();
    }
    onEnd?.();
  };
  utt.onerror = () => {
    if (currentSpeakId === id) {
      currentSpeakId = null;
      lastSpeakArgs = null;
      notifySpeechState();
    }
    onEnd?.();
  };
  synth.speak(utt);
  notifySpeechState();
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
  lastSpeakArgs = null;
  notifySpeechState();
}

export function getSpeakingId() {
  return currentSpeakId;
}

// ---------------------------------------------------------------------------
// Voice Controller — auto-language live dictation + smooth mic level meter
// (No pause button, no send button during recording; user stops with square
//  and edits the live-inserted text inside the composer textarea.)
// ---------------------------------------------------------------------------
export function createVoiceController(callbacks) {
  let active = false;
  let useRecorderFallback = false;

  let baseDraft = '';
  let finalText = '';
  let interimText = '';

  let recognition = null;
  let restartTimer = null;
  let timerId = null;
  let meterRaf = 0;
  let lastMeterAt = 0;
  let startedAt = 0;
  let wakeLock = null;
  let lastResultAt = 0;
  let stopping = false;

  let stream = null;
  let audioCtx = null;
  let analyser = null;
  let freqBuf = null;
  let recorder = null;
  let recChunks = [];

  function isSpeakingNow() {
    return active && !useRecorderFallback && performance.now() - lastResultAt < 1200;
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
    const elapsedSec = active ? Math.max(0, (performance.now() - startedAt) / 1000) : 0;
    callbacks.onStateChange?.({
      active,
      mode: active ? 'inline' : null,
      isSpeaking: isSpeakingNow(),
      isFallback: useRecorderFallback,
      elapsedSec,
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

  function startLevelMeter(micStream) {
    stopLevelMeter();
    if (!micStream) {
      // Gentle synthetic pulse only when speech results arrive without mic analyser access.
      const tick = (now) => {
        if (!active) return;
        if (now - lastMeterAt >= 55) {
          lastMeterAt = now;
          const level = isSpeakingNow() ? 0.35 + Math.random() * 0.45 : 0;
          callbacks.onLevel?.(level);
        }
        meterRaf = requestAnimationFrame(tick);
      };
      meterRaf = requestAnimationFrame(tick);
      return;
    }

    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      audioCtx = new AC();
      const src = audioCtx.createMediaStreamSource(micStream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.55;
      src.connect(analyser);
      freqBuf = new Uint8Array(analyser.frequencyBinCount);
      if (audioCtx.state === 'suspended') {
        audioCtx.resume?.().catch(() => {});
      }
      const tick = (now) => {
        if (!active) return;
        if (now - lastMeterAt >= 55 && analyser && freqBuf) {
          lastMeterAt = now;
          analyser.getByteTimeDomainData(freqBuf);
          let sum = 0;
          for (let i = 0; i < freqBuf.length; i++) {
            const v = (freqBuf[i] - 128) / 128;
            sum += v * v;
          }
          const rms = Math.sqrt(sum / freqBuf.length);
          // Silence stays strictly flat (dots); speech maps smoothly 0..1
          const level = rms < 0.018 ? 0 : Math.min(1, (rms - 0.018) * 7.5);
          callbacks.onLevel?.(level);
        }
        meterRaf = requestAnimationFrame(tick);
      };
      meterRaf = requestAnimationFrame(tick);
    } catch {
      analyser = null;
      freqBuf = null;
    }
  }

  function stopLevelMeter() {
    if (meterRaf) {
      cancelAnimationFrame(meterRaf);
      meterRaf = 0;
    }
    analyser = null;
    freqBuf = null;
    if (audioCtx) {
      try {
        if (audioCtx.state !== 'closed') audioCtx.close?.().catch?.(() => {});
      } catch {
        // ignore
      }
      audioCtx = null;
    }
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
    if (!SR || !active || useRecorderFallback || stopping) return;

    try {
      recognition = new SR();
    } catch {
      useRecorderFallback = true;
      startFallbackRecorder();
      return;
    }

    // Automatic listener language: leave browser/system auto-detection intact.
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
      if (event.error === 'network' && !useRecorderFallback) {
        useRecorderFallback = true;
        emitState();
        detachRecognition();
        (stream ? Promise.resolve(stream) : openMicStream()).then((s) => {
          if (s && active) {
            startLevelMeter(s);
            startFallbackRecorder();
          }
        });
      }
    };

    recognition.onend = () => {
      recognition = null;
      if (!active || useRecorderFallback || stopping) return;
      clearTimeout(restartTimer);
      restartTimer = setTimeout(() => {
        if (active && !useRecorderFallback && !stopping) {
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
      emitState();
    } catch {
      callbacks.onHint?.('Голосовой ввод не поддерживается в этом браузере.');
    }
  }

  function teardownMedia() {
    clearTimeout(restartTimer);
    clearInterval(timerId);
    stopLevelMeter();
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
    finalText = '';
    interimText = '';
    lastResultAt = 0;
    lastMeterAt = 0;
    baseDraft = callbacks.getInitialDraft?.() || '';
    useRecorderFallback = !getSpeechRecognition();
    startedAt = performance.now();
    callbacks.onHint?.('');

    emitState();
    emitTranscript();

    requestWakeLock();
    timerId = setInterval(() => emitState(), 350);

    // Open mic stream for smooth real-time level waveform (and recorder fallback if needed).
    const micStream = await openMicStream();
    if (!active) {
      teardownMedia();
      return;
    }

    if (useRecorderFallback) {
      if (!micStream) {
        callbacks.onHint?.('Микрофон недоступен — проверьте разрешение в браузере.');
        stop({ action: 'cancel' });
        return;
      }
      startLevelMeter(micStream);
      startFallbackRecorder();
    } else {
      startLevelMeter(micStream);
      startSpeechRecognition();
    }
    emitState();
  }

  /**
   * Stops voice input.
   * action: 'insert' (keep text in composer for editing) | 'cancel' (discard)
   */
  function stop({ action = 'insert', commit } = {}) {
    if (!active) return;
    const resolvedAction = commit === false ? 'cancel' : action;
    haptic(resolvedAction === 'insert' ? 10 : 6);

    const elapsedSec = Math.max(0, (performance.now() - startedAt) / 1000);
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
            autoSend: false,
          });
        } else if (resolvedAction !== 'cancel') {
          callbacks.onNoSpeech?.();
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
        callbacks.onDone?.({ action: 'insert', fullText: parts.fullText });
        if (!parts.draft.trim()) {
          callbacks.onNoSpeech?.();
        }
      }
    }

    teardownMedia();
    finalText = '';
    interimText = '';
    emitState({ elapsedSec: 0 });
  }

  return {
    start,
    stop,
    isActive: () => active,
    formatDuration,
  };
}
