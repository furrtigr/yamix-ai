// Yamix AI — Next-Gen Voice Input, Live Dictation Timeline, Voice Stage & TTS Engine
// Better than standard dictation:
//   - Adaptive noise-floor VAD (time-domain RMS) + 60fps scrolling waveform timeline
//   - Split finalized vs interim live transcript (zero flicker, crisp dimming)
//   - Android Chrome duplicate-phrase guard + smart punctuation voice commands (RU/EN)
//   - Seamless inline <-> full-screen Voice Stage handoff without restarting the mic
//   - Pause/Resume, direct Send vs Insert, Wake Lock, MediaRecorder Whisper fallback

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
// Voice Controller (Inline Timeline Dictation + Full-Screen Live Voice Stage)
// ---------------------------------------------------------------------------
const HISTORY_LEN = 72;

export function createVoiceController(callbacks) {
  let langIdx = Math.max(0, Math.min(LANGS.length - 1, callbacks.initialLangIdx || 0));
  let active = false;
  let mode = null; // 'inline' | 'stage'
  let paused = false;
  let useRecorderFallback = false;

  let baseDraft = '';
  let finalText = '';
  let interimText = '';

  let recognition = null;
  let restartTimer = null;
  let stream = null;
  let audioCtx = null;
  let analyser = null;
  let timeData = null;
  let freqData = null;
  let rafId = null;
  let timerId = null;
  let startedAt = 0;
  let pausedAt = 0;
  let totalPausedMs = 0;
  let wakeLock = null;

  // Adaptive VAD & scrolling amplitude history
  let smoothLevel = 0;
  let noiseFloor = 0.015;
  let vadFrames = 0;
  let isSpeaking = false;
  let lastSpeakPushAt = 0;
  let waveHistory = new Float32Array(HISTORY_LEN);
  let historyCursor = 0;

  let recorder = null;
  let recChunks = [];
  let inlineCanvas = null;
  let stageCanvas = null;
  let orbEl = null;

  function setVisualTargets({ inline, stage, orb }) {
    inlineCanvas = inline || null;
    stageCanvas = stage || null;
    orbEl = orb || null;
  }

  function currentLang() {
    return LANGS[langIdx];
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
      isSpeaking,
    });
  }

  function emitState(extra = {}) {
    const elapsedSec = active
      ? Math.max(0, ((paused ? pausedAt : performance.now()) - startedAt - totalPausedMs) / 1000)
      : 0;
    callbacks.onStateChange?.({
      active,
      mode,
      paused,
      isSpeaking,
      isFallback: useRecorderFallback,
      elapsedSec,
      level: smoothLevel,
      langLabel: currentLang().label,
      ...extra,
    });
  }

  function isLightTheme() {
    return document.documentElement.dataset.theme === 'light';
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

  function sampleAudioLevel(now) {
    let raw = 0;

    if (analyser && timeData && !paused) {
      analyser.getByteTimeDomainData(timeData);
      let sumSq = 0;
      for (let i = 0; i < timeData.length; i++) {
        const centered = (timeData[i] - 128) / 128;
        sumSq += centered * centered;
      }
      const rms = Math.sqrt(sumSq / timeData.length);

      // Calibrate adaptive noise floor
      vadFrames++;
      if (vadFrames <= 14) {
        noiseFloor = noiseFloor * 0.78 + Math.min(rms, 0.08) * 0.22;
      } else if (rms < noiseFloor) {
        noiseFloor = noiseFloor * 0.9 + rms * 0.1;
      } else {
        noiseFloor = noiseFloor * 0.996 + Math.min(rms, 0.06) * 0.004;
      }

      const gated = Math.max(0, rms - noiseFloor * 1.35);
      raw = Math.min(1, Math.pow(gated * 7.2, 0.74));

      // Hysteresis speaking detector
      const nextSpeaking = isSpeaking ? raw > 0.09 : raw > 0.16;
      if (nextSpeaking !== isSpeaking) {
        isSpeaking = nextSpeaking;
        emitState();
      }
    } else if (!paused) {
      // Calm gentle idle ripple if audio analyser unavailable
      const t = now / 420;
      raw = 0.08 + Math.abs(Math.sin(t)) * 0.1;
      isSpeaking = false;
    } else {
      isSpeaking = false;
    }

    // Fast attack, silky smooth release
    const coeff = raw > smoothLevel ? 0.36 : 0.14;
    smoothLevel += (raw - smoothLevel) * coeff;

    // Push into scrolling timeline at ~22 samples/sec (classic voice-memo cadence)
    if (!paused && now - lastSpeakPushAt >= 44) {
      lastSpeakPushAt = now;
      waveHistory[historyCursor] = Math.max(0.04, smoothLevel);
      historyCursor = (historyCursor + 1) % HISTORY_LEN;
    }
  }

  function prepCanvas(canvas) {
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.round(rect.width * dpr);
    const ch = Math.round(rect.height * dpr);
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw;
      canvas.height = ch;
    }
    return { ctx: canvas.getContext('2d'), cw, ch, dpr };
  }

  function drawBar(ctx, x, y, w, h, r) {
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x, y, w, h, r);
    else ctx.rect(x, y, w, h);
    ctx.fill();
  }

  function drawInlineTimeline() {
    const info = prepCanvas(inlineCanvas);
    if (!info) return;
    const { ctx, cw, ch, dpr } = info;
    ctx.clearRect(0, 0, cw, ch);

    const light = isLightTheme();
    const barW = 2.4 * dpr;
    const gap = 3 * dpr;
    const step = barW + gap;
    const maxBars = Math.max(12, Math.floor((cw - barW) / step));
    const count = Math.min(HISTORY_LEN, maxBars);
    const startX = cw - count * step + gap;
    const midY = ch / 2;

    // Draw oldest -> newest from left to right
    for (let i = 0; i < count; i++) {
      const idx = (historyCursor - count + i + HISTORY_LEN * 2) % HISTORY_LEN;
      const energy = waveHistory[idx];
      const recency = (i + 1) / count; // fade older left tail subtly
      const barH = Math.max(3 * dpr, energy * (ch * 0.86));
      const x = startX + i * step;
      const y = midY - barH / 2;

      if (paused) {
        ctx.fillStyle = light
          ? `rgba(82, 82, 91, ${(0.22 + recency * 0.2).toFixed(2)})`
          : `rgba(161, 161, 167, ${(0.18 + recency * 0.2).toFixed(2)})`;
      } else if (energy > 0.58 && i >= count - 10) {
        ctx.fillStyle = light
          ? `rgba(22, 163, 74, ${(0.65 + recency * 0.3).toFixed(2)})`
          : `rgba(74, 222, 128, ${(0.62 + recency * 0.35).toFixed(2)})`;
      } else if (energy > 0.1) {
        const alpha = 0.28 + recency * 0.68;
        ctx.fillStyle = light
          ? `rgba(26, 26, 28, ${alpha.toFixed(2)})`
          : `rgba(239, 239, 239, ${alpha.toFixed(2)})`;
      } else {
        ctx.fillStyle = light
          ? `rgba(26, 26, 28, ${(0.14 + recency * 0.12).toFixed(2)})`
          : `rgba(255, 255, 255, ${(0.12 + recency * 0.14).toFixed(2)})`;
      }

      drawBar(ctx, x, y, barW, barH, barW / 2);
    }
  }

  function drawStageSpectrum() {
    const info = prepCanvas(stageCanvas);
    if (!info) return;
    const { ctx, cw, ch, dpr } = info;
    ctx.clearRect(0, 0, cw, ch);

    const bars = 32;
    const heights = new Array(bars).fill(0.08);
    if (analyser && freqData && !paused) {
      analyser.getByteFrequencyData(freqData);
      const half = Math.ceil(bars / 2);
      for (let i = 0; i < half; i++) {
        const bin = Math.min(freqData.length - 1, Math.floor((i / half) * 44) + 1);
        const val = freqData[bin] / 255;
        const h = Math.max(0.08, Math.min(1, Math.pow(val, 1.05) * 1.25));
        heights[half - 1 - i] = h;
        if (half + i < bars) heights[half + i] = h;
      }
    } else if (!paused) {
      const t = performance.now() / 360;
      for (let i = 0; i < bars; i++) {
        heights[i] = 0.08 + Math.abs(Math.sin(t + i * 0.3)) * 0.18;
      }
    }

    const light = isLightTheme();
    const gap = 3.5 * dpr;
    const barW = Math.max(2.2 * dpr, (cw - gap * (bars - 1)) / bars);
    const totalW = bars * barW + (bars - 1) * gap;
    let x = (cw - totalW) / 2;
    const midY = ch / 2;

    for (let i = 0; i < bars; i++) {
      const e = heights[i];
      const barH = Math.max(3 * dpr, e * (ch * 0.84));
      const y = midY - barH / 2;
      if (paused) {
        ctx.fillStyle = light ? 'rgba(82, 82, 91, 0.32)' : 'rgba(161, 161, 167, 0.32)';
      } else if (e > 0.56) {
        ctx.fillStyle = light ? 'rgba(22, 163, 74, 0.92)' : 'rgba(74, 222, 128, 0.92)';
      } else {
        const alpha = 0.3 + e * 0.66;
        ctx.fillStyle = light
          ? `rgba(26, 26, 28, ${alpha.toFixed(2)})`
          : `rgba(239, 239, 239, ${alpha.toFixed(2)})`;
      }
      drawBar(ctx, x, y, barW, barH, barW / 2);
      x += barW + gap;
    }
  }

  function renderFrame(now) {
    sampleAudioLevel(now);

    if (orbEl && mode === 'stage') {
      const scale = paused ? 1 : 1 + smoothLevel * 0.14;
      orbEl.style.setProperty('--orb-scale', scale.toFixed(3));
      orbEl.classList.toggle('is-speaking', !paused && isSpeaking);
    }

    if (mode === 'inline') drawInlineTimeline();
    else if (mode === 'stage') drawStageSpectrum();

    if (active) {
      rafId = requestAnimationFrame(renderFrame);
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
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        audioCtx = new AC();
        if (audioCtx.state === 'suspended') {
          await audioCtx.resume().catch(() => {});
        }
        const src = audioCtx.createMediaStreamSource(s);
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.68;
        timeData = new Uint8Array(analyser.fftSize);
        freqData = new Uint8Array(analyser.frequencyBinCount);
        src.connect(analyser);
      }
      return s;
    } catch (err) {
      if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
        callbacks.onHint?.('Доступ к микрофону запрещён. Разрешите его в настройках браузера.');
      }
      return null;
    }
  }

  function startSpeechRecognition() {
    const SR = getSpeechRecognition();
    if (!SR || !active || paused || useRecorderFallback) return;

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
    };

    recognition.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        callbacks.onHint?.('Нет доступа к микрофону — разрешите доступ в браузере.');
        stop({ action: 'cancel' });
        return;
      }
      if (event.error === 'language-not-supported') {
        callbacks.onToast?.(`Язык ${currentLang().label} не поддерживается браузером`);
      }
      if (event.error === 'network' && stream && !useRecorderFallback) {
        callbacks.onHint?.('Нет сети для распознавания — записываю аудиоклип.');
        useRecorderFallback = true;
        emitState({ message: 'Аудиоклип (офлайн)…' });
        startFallbackRecorder();
      }
    };

    recognition.onend = () => {
      if (!active || paused || useRecorderFallback) return;
      clearTimeout(restartTimer);
      restartTimer = setTimeout(() => {
        if (active && !paused && !useRecorderFallback) {
          startSpeechRecognition();
        }
      }, 110);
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
    cancelAnimationFrame(rafId);
    rafId = null;
    releaseWakeLock();

    if (recognition) {
      recognition.onend = null;
      recognition.onerror = null;
      recognition.onresult = null;
      try {
        recognition.stop();
      } catch {
        // ignore
      }
      recognition = null;
    }

    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }

    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
    analyser = null;
    timeData = null;
    freqData = null;
    smoothLevel = 0;
    isSpeaking = false;

    if (orbEl) {
      orbEl.style.setProperty('--orb-scale', '1');
      orbEl.classList.remove('is-speaking');
    }
  }

  async function start(targetMode = 'inline') {
    if (active) {
      if (mode !== targetMode) setMode(targetMode);
      return;
    }

    stopSpeaking();
    haptic(12);
    active = true;
    mode = targetMode;
    paused = false;
    finalText = '';
    interimText = '';
    baseDraft = callbacks.getInitialDraft?.() || '';
    useRecorderFallback = !getSpeechRecognition();
    startedAt = performance.now();
    totalPausedMs = 0;
    pausedAt = 0;
    noiseFloor = 0.015;
    vadFrames = 0;
    isSpeaking = false;
    lastSpeakPushAt = 0;
    waveHistory.fill(0.04);
    historyCursor = 0;
    callbacks.onHint?.('');

    emitState({ message: useRecorderFallback ? 'Запись голоса…' : 'Слушаю…' });
    emitTranscript();

    requestWakeLock();
    timerId = setInterval(() => emitState(), 250);
    rafId = requestAnimationFrame(renderFrame);

    const micStream = await openMicStream();
    if (!active) {
      teardownMedia();
      return;
    }

    if (!micStream && useRecorderFallback) {
      stop({ action: 'cancel' });
      return;
    }

    if (useRecorderFallback) {
      startFallbackRecorder();
    } else {
      startSpeechRecognition();
    }
  }

  /** Seamlessly switch between inline bar & full-screen Voice Stage with zero mic restart */
  function setMode(nextMode) {
    if (!active || mode === nextMode) return;
    haptic(7);
    mode = nextMode;
    emitState({ message: paused ? 'Пауза' : useRecorderFallback ? 'Запись голоса…' : 'Слушаю…' });
    emitTranscript();
  }

  function togglePause() {
    if (!active) return;
    haptic(8);
    paused = !paused;
    if (paused) {
      pausedAt = performance.now();
      isSpeaking = false;
      if (recognition) {
        recognition.onend = null;
        try {
          recognition.stop();
        } catch {
          // ignore
        }
        recognition = null;
      }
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
      if (recognition) {
        recognition.onend = null;
        try {
          recognition.stop();
        } catch {
          // ignore
        }
        recognition = null;
      }
      setTimeout(() => {
        if (active && !paused && !useRecorderFallback) {
          startSpeechRecognition();
        }
      }, 140);
    }
  }

  /**
   * Stops voice input.
   * action: 'insert' (keep text in composer) | 'send' (commit & send immediately) | 'cancel' (discard)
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
    } else if (!wasFallback) {
      if (resolvedAction === 'cancel') {
        callbacks.onDone?.({ action: 'cancel', fullText: savedBase });
      } else {
        callbacks.onDone?.({ action: resolvedAction, fullText: parts.fullText });
      }
    }

    teardownMedia();
    mode = null;
    paused = false;
    pausedAt = 0;
    totalPausedMs = 0;
    finalText = '';
    interimText = '';
    emitState({ elapsedSec: 0, level: 0, message: '' });
  }

  return {
    start,
    stop,
    setMode,
    togglePause,
    cycleLang,
    setVisualTargets,
    isActive: () => active,
    getMode: () => mode,
    formatDuration,
  };
}
