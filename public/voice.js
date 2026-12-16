// Yamix AI — High-precision Voice Input & Live Voice Stage Engine
// Hybrid: Web Speech API (instant streaming STT) + Web Audio Analyser (60fps live waveform)
// + MediaRecorder fallback (captures playable audio clip for Whisper backend)

const LANGS = [
  { code: 'ru-RU', label: 'RU' },
  { code: 'en-US', label: 'EN' },
];

const getSpeechRecognition = () =>
  window.SpeechRecognition || window.webkitSpeechRecognition || null;

export function smartFormat(text) {
  if (!text) return '';
  let out = text
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.!?;:])/g, '$1')
    .replace(/([,.!?;:])([^\s\d])/g, '$1 $2')
    .trim();
  if (!out) return '';
  out = out.charAt(0).toUpperCase() + out.slice(1);
  // Capitalize after sentence endings
  out = out.replace(/([.!?]\s+)([a-zа-яё])/gi, (_, sep, ch) => sep + ch.toUpperCase());
  return out;
}

function formatDuration(sec) {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function haptic(ms = 10) {
  try {
    navigator.vibrate?.(ms);
  } catch {
    // ignore on unsupported platforms
  }
}

export function createVoiceController(callbacks) {
  // callbacks:
  //   onTranscript({ draft, fullText, isInterim })
  //   onAudioClip({ blob, mimeType, durationSec })
  //   onStateChange({ active, mode, paused, elapsedSec, level, langLabel, message })
  //   onHint(text)
  //   onToast(text)
  //   getInitialDraft() -> string

  let langIdx = 0;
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
  let freqData = null;
  let rafId = null;
  let timerId = null;
  let startedAt = 0;
  let pausedAt = 0;
  let totalPausedMs = 0;
  let smoothLevel = 0;

  let recorder = null;
  let recChunks = [];
  let canvases = [];
  let orbEl = null;

  function setCanvases(list, orb) {
    canvases = list.filter(Boolean);
    orbEl = orb || null;
  }

  function currentLang() {
    return LANGS[langIdx];
  }

  function combinedText() {
    const spoken = smartFormat([finalText, interimText].filter(Boolean).join(' '));
    if (!baseDraft) return spoken;
    if (!spoken) return baseDraft;
    const sep = /\s$/.test(baseDraft) ? '' : ' ';
    return `${baseDraft}${sep}${spoken}`;
  }

  function emitState(extra = {}) {
    const elapsedSec = active
      ? ((paused ? pausedAt : performance.now()) - startedAt - totalPausedMs) / 1000
      : 0;
    callbacks.onStateChange?.({
      active,
      mode,
      paused,
      elapsedSec,
      level: smoothLevel,
      langLabel: currentLang().label,
      ...extra,
    });
  }

  function drawWaveform() {
    let rawLevel = 0;
    const bars = 28;
    const heights = new Array(bars).fill(0.08);

    if (analyser && freqData && !paused) {
      analyser.getByteFrequencyData(freqData);
      let sum = 0;
      const usable = Math.min(freqData.length, 64);
      for (let i = 0; i < usable; i++) sum += freqData[i];
      rawLevel = Math.min(1, sum / (usable * 145));

      // Mirror spectrum around center for calm symmetrical wave
      const half = Math.ceil(bars / 2);
      for (let i = 0; i < half; i++) {
        const bin = Math.min(freqData.length - 1, Math.floor((i / half) * 42) + 1);
        const val = freqData[bin] / 255;
        const curved = Math.pow(val, 1.15);
        const h = Math.max(0.1, Math.min(1, curved * 1.15));
        heights[half - 1 - i] = h;
        if (half + i < bars) heights[half + i] = h;
      }
    } else if (!paused) {
      // Gentle idle ripple if analyser unavailable
      const t = performance.now() / 380;
      for (let i = 0; i < bars; i++) {
        const wave = Math.abs(Math.sin(t + i * 0.34));
        heights[i] = 0.1 + wave * 0.22;
      }
      rawLevel = 0.12;
    }

    smoothLevel += (rawLevel - smoothLevel) * 0.22;

    if (orbEl && mode === 'stage') {
      const scale = paused ? 1 : 1 + smoothLevel * 0.11;
      orbEl.style.setProperty('--orb-scale', scale.toFixed(3));
    }

    for (const canvas of canvases) {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const cw = Math.round(rect.width * dpr);
      const ch = Math.round(rect.height * dpr);
      if (canvas.width !== cw || canvas.height !== ch) {
        canvas.width = cw;
        canvas.height = ch;
      }

      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, cw, ch);

      const gap = 3.5 * dpr;
      const barW = Math.max(2 * dpr, (cw - gap * (bars - 1)) / bars);
      const totalW = bars * barW + (bars - 1) * gap;
      let x = (cw - totalW) / 2;
      const midY = ch / 2;

      for (let i = 0; i < bars; i++) {
        const energy = heights[i];
        const barH = Math.max(3 * dpr, energy * (ch * 0.82));
        const y = midY - barH / 2;

        // Subtle blend from monochrome white/gray to soft emerald on loud peaks
        if (energy > 0.56 && !paused) {
          ctx.fillStyle = 'rgba(74, 222, 128, 0.9)';
        } else if (paused) {
          ctx.fillStyle = 'rgba(161, 161, 167, 0.35)';
        } else {
          const alpha = 0.32 + energy * 0.65;
          ctx.fillStyle = `rgba(243, 243, 244, ${alpha.toFixed(2)})`;
        }

        const r = Math.min(barW / 2, barH / 2);
        ctx.beginPath();
        ctx.roundRect(x, y, barW, barH, r);
        ctx.fill();
        x += barW + gap;
      }
    }

    if (active) {
      rafId = requestAnimationFrame(drawWaveform);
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
        analyser.fftSize = 128;
        analyser.smoothingTimeConstant = 0.72;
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
        if (res.isFinal) {
          chunkFinal += t + ' ';
        } else {
          chunkInterim += t;
        }
      }
      if (chunkFinal.trim()) {
        finalText = `${finalText} ${chunkFinal}`.trim();
      }
      interimText = chunkInterim.trim();

      callbacks.onTranscript?.({
        draft: smartFormat([finalText, interimText].filter(Boolean).join(' ')),
        fullText: combinedText(),
        isInterim: Boolean(interimText),
      });
    };

    recognition.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        callbacks.onHint?.('Нет доступа к микрофону — разрешите доступ в браузере.');
        stop({ commit: false });
        return;
      }
      if (event.error === 'language-not-supported') {
        callbacks.onToast?.(`Язык ${currentLang().label} не поддерживается браузером`);
      }
      if (event.error === 'network' && stream && !useRecorderFallback) {
        callbacks.onHint?.('Нет сети для распознавания — записываю аудиоклип для Whisper.');
        useRecorderFallback = true;
        startFallbackRecorder();
      }
    };

    recognition.onend = () => {
      if (!active || paused || useRecorderFallback) return;
      // Seamless auto-restart for mobile Chrome silence cutoffs
      clearTimeout(restartTimer);
      restartTimer = setTimeout(() => {
        if (active && !paused && !useRecorderFallback) {
          startSpeechRecognition();
        }
      }, 120);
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
      emitState({ message: 'Запись голоса (аудиоклип)…' });
    } catch {
      callbacks.onHint?.('Голосовой ввод не поддерживается в этом браузере.');
    }
  }

  function teardownMedia() {
    clearTimeout(restartTimer);
    clearInterval(timerId);
    cancelAnimationFrame(rafId);
    rafId = null;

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
    freqData = null;
    smoothLevel = 0;

    if (orbEl) {
      orbEl.style.setProperty('--orb-scale', '1');
    }
  }

  async function start(targetMode = 'inline') {
    if (active) {
      stop({ commit: true });
      return;
    }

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
    callbacks.onHint?.('');

    emitState({ message: useRecorderFallback ? 'Запись голоса…' : 'Слушаю…' });

    timerId = setInterval(() => emitState(), 250);
    rafId = requestAnimationFrame(drawWaveform);

    const micStream = await openMicStream();
    if (!active) {
      // User canceled during permission prompt
      teardownMedia();
      return;
    }

    if (!micStream && useRecorderFallback) {
      stop({ commit: false });
      return;
    }

    if (useRecorderFallback) {
      startFallbackRecorder();
    } else {
      startSpeechRecognition();
    }
  }

  function togglePause() {
    if (!active) return;
    haptic(8);
    paused = !paused;
    if (paused) {
      pausedAt = performance.now();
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
      emitState({ message: 'Слушаю…' });
    }
  }

  function cycleLang() {
    langIdx = (langIdx + 1) % LANGS.length;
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
      }, 150);
    }
  }

  function stop({ commit = true } = {}) {
    if (!active) return;
    haptic(commit ? 10 : 6);

    const elapsedSec = ((paused ? pausedAt : performance.now()) - startedAt - totalPausedMs) / 1000;
    const savedRecorder = recorder;
    const wasFallback = useRecorderFallback;
    const spokenText = combinedText();
    const fallbackDraft = baseDraft;

    active = false;
    recorder = null;

    if (wasFallback && savedRecorder && savedRecorder.state !== 'inactive') {
      const mimeType = savedRecorder.mimeType || 'audio/webm';
      savedRecorder.onstop = () => {
        if (commit && recChunks.length > 0) {
          const blob = new Blob(recChunks, { type: mimeType });
          callbacks.onAudioClip?.({ blob, mimeType, durationSec: elapsedSec });
        }
        recChunks = [];
      };
      try {
        savedRecorder.stop();
      } catch {
        // ignore
      }
    } else if (!wasFallback) {
      if (commit) {
        callbacks.onTranscript?.({
          draft: smartFormat([finalText, interimText].filter(Boolean).join(' ')),
          fullText: spokenText,
          isInterim: false,
        });
      } else {
        // Cancel restores user's original pre-dictation draft cleanly
        callbacks.onTranscript?.({
          draft: '',
          fullText: fallbackDraft,
          isInterim: false,
        });
      }
    }

    teardownMedia();
    mode = null;
    paused = false;
    finalText = '';
    interimText = '';
    emitState({ elapsedSec: 0, level: 0, message: '' });
  }

  return {
    start,
    stop,
    togglePause,
    cycleLang,
    setCanvases,
    isActive: () => active,
    getMode: () => mode,
    formatDuration,
  };
}
