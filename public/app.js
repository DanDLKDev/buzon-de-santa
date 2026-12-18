const form = document.getElementById('carta-form');
const nombreInput = document.getElementById('nombre');
const ciudadInput = document.getElementById('ciudad');
const cartaInput = document.getElementById('carta');
const charCounter = document.getElementById('char-counter');
const feedbackEl = document.getElementById('form-feedback');
const submitBtn = document.getElementById('submit-btn');

const elfActor = document.getElementById('elf-actor');
const mailFly = document.getElementById('mail-fly');
const grinchActor = document.getElementById('grinch-actor');
const sceneStatus = document.getElementById('scene-status');
const scenePanel = document.querySelector('.scene-panel');
const santaScene = document.getElementById('santa-scene');

const postcardModal = document.getElementById('santa-postcard-modal');
const santaPostcard = postcardModal.querySelector('.santa-postcard');
const postcardTitle = document.getElementById('postcard-title');
const postcardReply = document.getElementById('postcard-reply');
const closePostcardBtn = document.getElementById('close-postcard-btn');

const snowCanvas = document.getElementById('snow-canvas');
const fireworksCanvas = document.getElementById('fireworks-canvas');
const audioToggleBtn = document.getElementById('audio-toggle');
const audioLabel = audioToggleBtn.querySelector('.audio-label');

const lettersList = document.getElementById('letters-list');
const lettersCount = document.getElementById('letters-count');

const MAX_CHARS = 500;
const CLIMB_THRESHOLD_CHARS = 180;

// Trayectoria continua en la escalera (0% pie en la nieve -> 100% boca del buzón)
const LADDER_START = { bottom: 4, right: 1.5 };
const LADDER_END = { bottom: 45, right: 10 };
const CLIMB_DURATION_MS = 2400;
const CELEBRATION_DURATION_MS = 2800;
const mobileMediaQuery = window.matchMedia('(max-width: 900px)');

let cartasCache = [];
let animandoEnvio = false;
let goblinCelebrandoEnvio = false;
let goblinCelebracionTimeoutId = null;
let climbRafId = null;
let mailEnterTimeoutId = null;
let deliverResetTimeoutId = null;
let postcardTimeoutId = null;
let currentProgress = 0;
let lastWalkCharCount = 0;
let walkTimeoutId = null;
let lastBellTime = 0;
let lastBehavior = 'Me porté muy bien';
let pendingScrollToNewLetter = false;

/* =========================================================
 * 1. MOTOR DE AUDIO SINTETIZADO (WEB AUDIO API)
 * ======================================================= */
class SantaAudioEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.musicGain = null;
    this.musicTimerId = null;
    this.musicPlaying = false;
    this.musicStarting = false;
    this.musicStep = 0;
    this.musicBeatAccum = 0;
    this.nextNoteTime = 0;
    this.lookaheadMs = 25;
    this.scheduleAheadTimeSec = 0.12;
    this.hasUserInteracted = false;
    this.overdriveCurve = this.buildOverdriveCurve(2.6);

    // Melodía navideña estilo Trans-Siberian Orchestra en 3/4 (~134 BPM)
    // [frecuencia Hz (0 = silencio), duración en tiempos de negra]
    this.carolSequence = [
      // Anacrusa + Frase 1
      [392.0, 1],
      [523.25, 1], [523.25, 0.5], [587.33, 0.5], [523.25, 0.5], [493.88, 0.5], [440.0, 1], [440.0, 1],
      // Frase 2
      [440.0, 1], [587.33, 1], [587.33, 0.5], [659.25, 0.5], [587.33, 0.5], [523.25, 0.5], [493.88, 1], [392.0, 1],
      // Frase 3
      [392.0, 1], [659.25, 1], [659.25, 0.5], [698.46, 0.5], [659.25, 0.5], [587.33, 0.5], [523.25, 1], [440.0, 1],
      // Frase 4 (final épico) + respiro
      [392.0, 0.5], [392.0, 0.5], [440.0, 1], [587.33, 1], [493.88, 1], [523.25, 2],
      [0, 1],
    ];

    // Power chords en tiempos fuertes de cada compás de 3/4 (C3, F3, D3, G3, E3, A3, G3, C3)
    this.powerChords = [
      130.81, // C3
      174.61, // F3
      146.83, // D3
      196.0,  // G3
      164.81, // E3
      220.0,  // A3
      196.0,  // G3
      130.81, // C3
    ];
  }

  buildOverdriveCurve(drive = 2.6) {
    const samples = 1024;
    const curve = new Float32Array(samples);
    const norm = Math.tanh(drive);
    for (let i = 0; i < samples; i += 1) {
      const x = (i * 2) / samples - 1;
      curve[i] = Math.tanh(x * drive) / norm;
    }
    return curve;
  }

  ensureContext() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (!this.musicGain) {
      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.setValueAtTime(0.06, this.ctx.currentTime);
      this.musicGain.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  unlockAndStartMusic() {
    this.hasUserInteracted = true;
    if (this.muted) return;

    const ctx = this.ensureContext();
    if (!ctx) return;

    if (ctx.state === 'suspended') {
      ctx.resume()
        .then(() => {
          if (!this.muted && !this.musicPlaying) {
            this.startBackgroundMusic();
          }
        })
        .catch(() => {});
      return;
    }

    if (!this.musicPlaying) {
      this.startBackgroundMusic();
    }
  }

  createGuitarVoice(freq, durationSec, isLongNote = false, startTime = null) {
    if (this.muted || !this.ctx || !this.musicGain || freq <= 0) return;

    const now = startTime ?? this.ctx.currentTime;
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const shaper = this.ctx.createWaveShaper();
    const cabFilter = this.ctx.createBiquadFilter();
    const noteGain = this.ctx.createGain();

    osc1.type = 'sawtooth';
    osc1.frequency.setValueAtTime(freq, now);

    osc2.type = 'sawtooth';
    osc2.frequency.setValueAtTime(freq, now);
    osc2.detune.setValueAtTime(6, now);

    shaper.curve = this.overdriveCurve;
    shaper.oversample = '2x';

    // Simulador de caja/amplificador de guitarra: elimina zumbido agudo digital
    cabFilter.type = 'lowpass';
    cabFilter.frequency.setValueAtTime(2300, now);
    cabFilter.Q.setValueAtTime(1.2, now);

    const attackSec = 0.016;
    const releaseSec = Math.max(0.18, durationSec * 0.92);
    const totalSec = attackSec + releaseSec;

    noteGain.gain.setValueAtTime(0.0001, now);
    noteGain.gain.linearRampToValueAtTime(0.95, now + attackSec);
    noteGain.gain.exponentialRampToValueAtTime(0.0001, now + totalSec);

    osc1.connect(shaper);
    osc2.connect(shaper);
    shaper.connect(cabFilter);
    cabFilter.connect(noteGain);
    noteGain.connect(this.musicGain);

    let lfo = null;
    if (isLongNote) {
      lfo = this.ctx.createOscillator();
      const lfoGain = this.ctx.createGain();
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(5.5, now);
      lfoGain.gain.setValueAtTime(0, now);
      lfoGain.gain.linearRampToValueAtTime(14, now + 0.14);
      lfo.connect(lfoGain);
      lfoGain.connect(osc1.detune);
      lfoGain.connect(osc2.detune);
      lfo.start(now);
      lfo.stop(now + totalSec + 0.04);
    }

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + totalSec + 0.04);
    osc2.stop(now + totalSec + 0.04);
  }

  playPowerChord(rootFreq, durationSec, startTime = null) {
    if (this.muted || !this.ctx || !this.musicGain || rootFreq <= 0) return;

    const now = startTime ?? this.ctx.currentTime;
    const rootOsc = this.ctx.createOscillator();
    const fifthOsc = this.ctx.createOscillator();
    const shaper = this.ctx.createWaveShaper();
    const lowFilter = this.ctx.createBiquadFilter();
    const chordGain = this.ctx.createGain();

    rootOsc.type = 'sawtooth';
    rootOsc.frequency.setValueAtTime(rootFreq, now);

    fifthOsc.type = 'sawtooth';
    fifthOsc.frequency.setValueAtTime(rootFreq * 1.5, now);

    shaper.curve = this.overdriveCurve;
    lowFilter.type = 'lowpass';
    lowFilter.frequency.setValueAtTime(600, now);
    lowFilter.Q.setValueAtTime(0.9, now);

    const totalSec = Math.min(0.65, durationSec * 0.9);
    chordGain.gain.setValueAtTime(0.0001, now);
    chordGain.gain.linearRampToValueAtTime(0.75, now + 0.018);
    chordGain.gain.exponentialRampToValueAtTime(0.0001, now + totalSec);

    rootOsc.connect(shaper);
    fifthOsc.connect(shaper);
    shaper.connect(lowFilter);
    lowFilter.connect(chordGain);
    chordGain.connect(this.musicGain);

    rootOsc.start(now);
    fifthOsc.start(now);
    rootOsc.stop(now + totalSec + 0.04);
    fifthOsc.stop(now + totalSec + 0.04);
  }

  playGlockenspiel(freq, startTime = null) {
    if (this.muted || !this.ctx || !this.musicGain || freq <= 0) return;

    const now = startTime ?? this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq * 2, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.2, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);

    osc.connect(gain);
    gain.connect(this.musicGain);

    osc.start(now);
    osc.stop(now + 0.25);
  }

  scheduleCarolStep(noteTime) {
    const [freq, beats] = this.carolSequence[this.musicStep];
    const beatSec = 0.448; // ~134 BPM
    const durationSec = beats * beatSec;

    if (freq > 0) {
      this.createGuitarVoice(freq, durationSec, beats >= 1.5, noteTime);
      this.playGlockenspiel(freq, noteTime);
    }

    // Golpe de power chord en el tiempo 1 de cada compás de 3/4 (tras anacrusa de 1 tiempo)
    if (this.musicBeatAccum >= 1 && (this.musicBeatAccum - 1) % 3 === 0) {
      const barIndex = Math.floor((this.musicBeatAccum - 1) / 3) % this.powerChords.length;
      this.playPowerChord(this.powerChords[barIndex], beatSec * 1.4, noteTime);
    }

    this.nextNoteTime += durationSec;
    this.musicBeatAccum += beats;
    this.musicStep = (this.musicStep + 1) % this.carolSequence.length;
    if (this.musicStep === 0) {
      this.musicBeatAccum = 0;
    }
  }

  scheduleCarolNotes() {
    if (!this.musicPlaying || this.muted || !this.ctx) return;

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
      return;
    }

    // Si el hilo principal estuvo pausado (ej. pestaña en segundo plano), realinear sin ráfaga
    if (this.nextNoteTime < this.ctx.currentTime - 0.25) {
      this.nextNoteTime = this.ctx.currentTime + 0.05;
    }

    while (this.nextNoteTime < this.ctx.currentTime + this.scheduleAheadTimeSec) {
      this.scheduleCarolStep(this.nextNoteTime);
    }
  }

  startBackgroundMusic() {
    if (this.muted || this.musicPlaying || this.musicStarting) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const beginLoop = () => {
      this.musicStarting = false;
      if (this.muted || this.musicPlaying) return;
      if (this.musicGain) {
        this.musicGain.gain.cancelScheduledValues(ctx.currentTime);
        this.musicGain.gain.setValueAtTime(0.06, ctx.currentTime);
      }
      clearInterval(this.musicTimerId);
      this.musicTimerId = null;
      this.musicPlaying = true;
      this.nextNoteTime = ctx.currentTime + 0.05;
      this.scheduleCarolNotes();
      this.musicTimerId = setInterval(() => {
        this.scheduleCarolNotes();
      }, this.lookaheadMs);
    };

    if (ctx.state === 'suspended') {
      this.musicStarting = true;
      ctx.resume()
        .then(beginLoop)
        .catch(() => {
          this.musicStarting = false;
        });
      return;
    }

    beginLoop();
  }

  pauseBackgroundMusic() {
    this.musicPlaying = false;
    this.musicStarting = false;
    clearInterval(this.musicTimerId);
    this.musicTimerId = null;

    if (this.ctx && this.musicGain) {
      const now = this.ctx.currentTime;
      this.musicGain.gain.cancelScheduledValues(now);
      this.musicGain.gain.linearRampToValueAtTime(0.0001, now + 0.08);
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    audioToggleBtn.classList.toggle('is-muted', this.muted);
    audioToggleBtn.setAttribute('aria-pressed', String(!this.muted));
    audioToggleBtn.setAttribute(
      'aria-label',
      this.muted ? 'Activar efectos de sonido' : 'Silenciar efectos de sonido'
    );
    audioLabel.textContent = this.muted ? 'Silenciado' : 'Audio activo';

    if (this.muted) {
      this.pauseBackgroundMusic();
    } else if (this.hasUserInteracted) {
      this.startBackgroundMusic();
    }
  }

  playSleighBell() {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const baseFreqs = [2180, 2910, 3840];

    baseFreqs.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq + (Math.random() * 45 - 22), now);

      const peak = 0.028 / (idx + 1);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(peak, now + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16 + idx * 0.03);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.22);
    });
  }

  playGrinchGrowl() {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(148, now);
    osc.frequency.exponentialRampToValueAtTime(76, now + 0.36);

    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(22, now);
    lfoGain.gain.setValueAtTime(14, now);
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(420, now);
    filter.Q.setValueAtTime(4, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.085, now + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.4);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    lfo.start(now);
    osc.stop(now + 0.42);
    lfo.stop(now + 0.42);
  }

  playFireworkBurst() {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;

    // 1. Estallido suave con ruido filtrado
    const bufferSize = Math.floor(ctx.sampleRate * 0.32);
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const output = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i += 1) {
      output[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.08));
    }

    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;

    const bandpass = ctx.createBiquadFilter();
    bandpass.type = 'bandpass';
    bandpass.frequency.setValueAtTime(900 + Math.random() * 500, now);
    bandpass.Q.setValueAtTime(0.9, now);

    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.11, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);

    noise.connect(bandpass);
    bandpass.connect(noiseGain);
    noiseGain.connect(ctx.destination);
    noise.start(now);

    // 2. Chispas agudas brillantes
    [1320, 1760, 2240].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      const t = now + 0.04 + i * 0.045;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq + Math.random() * 180, t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.024, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);

      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.24);
    });
  }

  playVictoryFanfare() {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    // Arpegio mayor ascendente estilo retro/chiptune + acorde final brillante
    const notes = [
      { freq: 523.25, delay: 0.0, dur: 0.11, vol: 0.055 },   // C5
      { freq: 659.25, delay: 0.09, dur: 0.11, vol: 0.055 },  // E5
      { freq: 783.99, delay: 0.18, dur: 0.11, vol: 0.06 },   // G5
      { freq: 1046.5, delay: 0.27, dur: 0.14, vol: 0.065 },  // C6
      { freq: 783.99, delay: 0.41, dur: 0.11, vol: 0.055 },  // G5
      { freq: 1046.5, delay: 0.52, dur: 0.48, vol: 0.07 },   // C6 triunfal
      { freq: 1318.5, delay: 0.52, dur: 0.48, vol: 0.04 },   // E6 armonía
      { freq: 1567.98, delay: 0.52, dur: 0.48, vol: 0.03 },  // G6 brillo
    ];

    notes.forEach(({ freq, delay, dur, vol }) => {
      const start = now + delay;
      const osc = ctx.createOscillator();
      const bell = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = 'square';
      osc.frequency.setValueAtTime(freq, start);

      bell.type = 'triangle';
      bell.frequency.setValueAtTime(freq * 2, start);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(3200, start);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(vol, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

      osc.connect(filter);
      bell.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);

      osc.start(start);
      bell.start(start);
      osc.stop(start + dur + 0.03);
      bell.stop(start + dur + 0.03);
    });
  }

  playWhooshClimb(durationSeconds = 1.1) {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const dur = Math.max(0.4, durationSeconds);
    const now = ctx.currentTime;

    // 1. Silbido ascendente caricaturesco ("fiuuuummm!")
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(1100, now + dur * 0.92);

    oscGain.gain.setValueAtTime(0.0001, now);
    oscGain.gain.linearRampToValueAtTime(0.055, now + Math.min(0.14, dur * 0.2));
    oscGain.gain.setValueAtTime(0.05, now + dur * 0.65);
    oscGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(oscGain);
    oscGain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.04);

    // 2. Ruido blanco con filtro pasa-banda ascendente (efecto aire/impulso)
    const bufferSize = Math.floor(ctx.sampleRate * dur);
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const output = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i += 1) {
      output[i] = Math.random() * 2 - 1;
    }

    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;

    const bandpass = ctx.createBiquadFilter();
    bandpass.type = 'bandpass';
    bandpass.Q.setValueAtTime(2.4, now);
    bandpass.frequency.setValueAtTime(350, now);
    bandpass.frequency.exponentialRampToValueAtTime(1800, now + dur * 0.95);

    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.0001, now);
    noiseGain.gain.linearRampToValueAtTime(0.07, now + Math.min(0.16, dur * 0.22));
    noiseGain.gain.setValueAtTime(0.055, now + dur * 0.65);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    noise.connect(bandpass);
    bandpass.connect(noiseGain);
    noiseGain.connect(ctx.destination);
    noise.start(now);
    noise.stop(now + dur + 0.02);
  }

  playMagicChimes() {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const chimeNotes = [1046.5, 1318.51, 1567.98, 1975.53, 2093.0, 2637.02];

    chimeNotes.forEach((freq, idx) => {
      const start = now + idx * 0.065;
      const osc = ctx.createOscillator();
      const shimmer = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);

      shimmer.type = 'triangle';
      shimmer.frequency.setValueAtTime(freq * 2, start);

      const shimmerGain = ctx.createGain();
      shimmerGain.gain.setValueAtTime(0.22, start);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.042, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.55);

      osc.connect(gain);
      shimmer.connect(shimmerGain);
      shimmerGain.connect(gain);
      gain.connect(ctx.destination);

      osc.start(start);
      shimmer.start(start);
      osc.stop(start + 0.58);
      shimmer.stop(start + 0.58);
    });
  }
}

const soundEngine = new SantaAudioEngine();

const handleFirstAudioGesture = (event) => {
  if (event.target && audioToggleBtn.contains(event.target)) {
    return;
  }
  soundEngine.unlockAndStartMusic();
  if (soundEngine.ctx && soundEngine.ctx.state === 'running' && soundEngine.musicPlaying) {
    ['pointerdown', 'touchstart', 'click', 'keydown'].forEach((evt) => {
      window.removeEventListener(evt, handleFirstAudioGesture);
    });
  }
};

['pointerdown', 'touchstart', 'click', 'keydown'].forEach((evt) => {
  window.addEventListener(evt, handleFirstAudioGesture, { passive: true });
});

audioToggleBtn.addEventListener('click', () => {
  soundEngine.hasUserInteracted = true;
  soundEngine.toggleMute();
  if (!soundEngine.muted) {
    soundEngine.playSleighBell();
  }
});

/* =========================================================
 * 2. NIEVE SUTIL EN CANVAS DETRÁS DE LAS TARJETAS
 * ======================================================= */
function iniciarNieveFondo() {
  const ctx = snowCanvas.getContext('2d');
  if (!ctx) return;

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let width = 0;
  let height = 0;
  let flakes = [];

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    snowCanvas.width = Math.floor(width * dpr);
    snowCanvas.height = Math.floor(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const targetCount = Math.min(95, Math.max(40, Math.floor((width * height) / 18000)));
    flakes = Array.from({ length: targetCount }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      r: 1.4 + Math.random() * 2.8,
      vy: 0.35 + Math.random() * 0.85,
      vx: (Math.random() - 0.5) * 0.35,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.35 + Math.random() * 0.5,
    }));
  };

  resize();
  window.addEventListener('resize', resize);

  const render = () => {
    ctx.clearRect(0, 0, width, height);

    for (const f of flakes) {
      if (!reduceMotion) {
        f.phase += 0.015;
        f.y += f.vy;
        f.x += f.vx + Math.sin(f.phase) * 0.25;

        if (f.y > height + 6) {
          f.y = -6;
          f.x = Math.random() * width;
        }
        if (f.x > width + 6) f.x = -6;
        if (f.x < -6) f.x = width + 6;
      }

      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(255, 253, 245, ${f.alpha})`;
      ctx.fill();
    }

    if (!reduceMotion) {
      requestAnimationFrame(render);
    }
  };

  render();
}

iniciarNieveFondo();

/* =========================================================
 * 4. FUEGOS ARTIFICIALES EN CANVAS SOBRE LA ESCENA
 * ======================================================= */
const FIREWORK_COLORS = [
  '#F59E0B', // Dorado
  '#FDE047', // Dorado claro
  '#DC2626', // Rojo
  '#EF4444', // Rojo brillante
  '#84CC16', // Verde
  '#22C55E', // Verde festivo
  '#FFFFFF', // Blanco
];

let fireworkParticles = [];
let fireworksRafId = null;

function syncFireworksCanvasSize() {
  const rect = fireworksCanvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return { w: 600, h: 338 };
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  fireworksCanvas.width = Math.floor(rect.width * dpr);
  fireworksCanvas.height = Math.floor(rect.height * dpr);
  const ctx = fireworksCanvas.getContext('2d');
  if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { w: rect.width, h: rect.height };
}

function crearExplosionFuegos(nx, ny, count = 42) {
  const { w, h } = syncFireworksCanvasSize();
  const cx = nx * w;
  const cy = ny * h;

  for (let i = 0; i < count; i += 1) {
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.22;
    const speed = 1.4 + Math.random() * 3.8;
    const color = FIREWORK_COLORS[Math.floor(Math.random() * FIREWORK_COLORS.length)];
    fireworkParticles.push({
      x: cx,
      y: cy,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 0.6,
      size: 2 + Math.random() * 2.5,
      color,
      alpha: 1,
      decay: 0.014 + Math.random() * 0.012,
      gravity: 0.055,
    });
  }
}

function animarFuegosArtificiales() {
  const ctx = fireworksCanvas.getContext('2d');
  if (!ctx) return;

  const rect = fireworksCanvas.getBoundingClientRect();
  ctx.clearRect(0, 0, rect.width, rect.height);

  fireworkParticles = fireworkParticles.filter((p) => p.alpha > 0.02);

  for (const p of fireworkParticles) {
    p.x += p.vx;
    p.y += p.vy;
    p.vy += p.gravity;
    p.vx *= 0.985;
    p.alpha -= p.decay;

    ctx.save();
    ctx.globalAlpha = Math.max(0, p.alpha);
    ctx.fillStyle = p.color;
    ctx.shadowColor = p.color;
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  if (fireworkParticles.length > 0) {
    fireworksRafId = requestAnimationFrame(animarFuegosArtificiales);
  } else {
    ctx.clearRect(0, 0, rect.width, rect.height);
    fireworksRafId = null;
  }
}

function lanzarFuegosArtificiales() {
  // Ráfagas escalonadas dentro de los 2,8 segundos de celebración
  const bursts = [
    // Ráfaga 1 (inicio)
    { delay: 0, nx: 0.68, ny: 0.24, count: 44 },
    { delay: 200, nx: 0.44, ny: 0.22, count: 40 },
    { delay: 400, nx: 0.78, ny: 0.18, count: 42 },
    // Ráfaga 2 (mitad del festejo)
    { delay: 1000, nx: 0.56, ny: 0.25, count: 44 },
    { delay: 1250, nx: 0.35, ny: 0.2, count: 40 },
    // Ráfaga 3 (cierre festivo antes de la postal)
    { delay: 1850, nx: 0.72, ny: 0.24, count: 42 },
    { delay: 2150, nx: 0.54, ny: 0.18, count: 46 },
  ];

  bursts.forEach((b) => {
    setTimeout(() => {
      crearExplosionFuegos(b.nx, b.ny, b.count);
      soundEngine.playFireworkBurst();
      if (!fireworksRafId) {
        fireworksRafId = requestAnimationFrame(animarFuegosArtificiales);
      }
    }, b.delay);
  });
}

/* =========================================================
 * 5. LÓGICA DE ESCENA, ELFO, GOBLIN Y FORMULARIO
 * ======================================================= */
function obtenerComportamientoActual() {
  const seleccionado = form.querySelector('input[name="comportamiento"]:checked');
  return seleccionado ? seleccionado.value : 'Me porté muy bien';
}

function reiniciarElfoAlPie() {
  elfActor.classList.remove('is-walking', 'is-climbing-to-mailbox', 'is-delivering', 'is-at-top');
  elfActor.style.removeProperty('--climb-duration');
  elfActor.style.bottom = `${LADDER_START.bottom.toFixed(2)}%`;
  elfActor.style.right = `${LADDER_START.right.toFixed(2)}%`;
  currentProgress = 0;
}

function moverElfoAProgreso(progreso) {
  const t = Math.max(0, Math.min(1, progreso));
  const bottom = LADDER_START.bottom + (LADDER_END.bottom - LADDER_START.bottom) * t;
  const right = LADDER_START.right + (LADDER_END.right - LADDER_START.right) * t;

  elfActor.style.bottom = `${bottom.toFixed(2)}%`;
  elfActor.style.right = `${right.toFixed(2)}%`;
  elfActor.classList.toggle('is-at-top', t >= 0.999);

  currentProgress = t;
}

function actualizarEscenaPorEscritura(conSonido = false) {
  const longitud = cartaInput.value.length;
  charCounter.textContent = `${longitud} / ${MAX_CHARS}`;
  charCounter.classList.toggle('near-limit', longitud >= 430);

  if (conSonido && longitud > 0) {
    const now = performance.now();
    if (now - lastBellTime > 140) {
      soundEngine.playSleighBell();
      lastBellTime = now;
    }
  }

  if (animandoEnvio) return;

  reiniciarElfoAlPie();

  if (longitud === 0) {
    sceneStatus.textContent = 'Esperando tu carta...';
  } else {
    sceneStatus.textContent = 'Escribiendo tu carta... El elfo espera al pie de la escalera';
  }
}

function actualizarEstadoGrinch(conSonido = false) {
  const comportamiento = obtenerComportamientoActual();
  const esModoGrinch = comportamiento === 'Modo Grinch';
  const estaFeliz = goblinCelebrandoEnvio && !esModoGrinch;

  grinchActor.classList.toggle('grinch-party', estaFeliz);
  grinchActor.classList.toggle('grinch-protest', !estaFeliz);

  if (conSonido && esModoGrinch && lastBehavior !== 'Modo Grinch') {
    soundEngine.playGrinchGrowl();
  }
  lastBehavior = comportamiento;
}

function claseInsigniaComportamiento(comportamiento) {
  if (comportamiento === 'Modo Grinch') return 'grinch';
  if (comportamiento === 'Me porté muy bien') return 'good';
  return 'ok';
}

function renderizarCartas() {
  lettersCount.textContent =
    cartasCache.length === 1 ? '1 carta' : `${cartasCache.length} cartas`;

  lettersList.innerHTML = '';

  if (cartasCache.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'empty-state';
    empty.textContent = 'Aún no hay cartas en el buzón. ¡Sé la primera persona en escribir!';
    lettersList.appendChild(empty);
    return;
  }

  for (const item of cartasCache) {
    const article = document.createElement('article');
    article.className = 'letter-item';

    const meta = document.createElement('div');
    meta.className = 'letter-meta';

    const author = document.createElement('span');
    author.className = 'letter-author';
    author.textContent = `${item.nombre} · ${item.ciudad}`;

    const badge = document.createElement('span');
    badge.className = `behavior-badge ${claseInsigniaComportamiento(item.comportamiento)}`;
    badge.textContent = item.comportamiento;

    meta.append(author, badge);

    const body = document.createElement('p');
    body.className = 'letter-body';
    body.textContent = item.carta;

    const reply = document.createElement('div');
    reply.className = 'santa-reply';

    const replyTitle = document.createElement('span');
    replyTitle.className = 'santa-reply-title';
    replyTitle.textContent = 'Respuesta oficial del Polo Norte:';

    const replyText = document.createElement('div');
    replyText.textContent = item.respuestaSanta;

    reply.append(replyTitle, replyText);
    article.append(meta, body, reply);
    lettersList.appendChild(article);
  }
}

async function cargarCartasIniciales() {
  try {
    const response = await fetch('/api/cartas');
    if (!response.ok) throw new Error('No se pudieron cargar las cartas');
    const data = await response.json();
    cartasCache = Array.isArray(data.cartas) ? data.cartas : [];
    renderizarCartas();
  } catch (_err) {
    lettersList.innerHTML =
      '<p class="empty-state">No fue posible conectar con el buzón del Polo Norte.</p>';
  }
}

function scrollHaciaEscena() {
  const target = scenePanel || santaScene;
  if (target) {
    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

function scrollHaciaNuevaCarta() {
  const nuevaCartaEl = lettersList.querySelector('.letter-item');
  if (nuevaCartaEl) {
    nuevaCartaEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}

function abrirEscenaMovil() {
  if (!mobileMediaQuery.matches) return;
  scenePanel.classList.add('is-mobile-fullscreen');
  document.body.classList.add('modal-open');
}

function abrirPostalSanta(carta) {
  if (!carta) return;

  postcardTitle.textContent = `${carta.nombre} · ${carta.ciudad}`;
  postcardReply.textContent = carta.respuestaSanta;

  const sceneRect = santaScene.getBoundingClientRect();
  let dx = 160;
  let dy = -120;
  if (sceneRect.width > 0 && sceneRect.height > 0) {
    const mailboxX = sceneRect.left + sceneRect.width * 0.74;
    const mailboxY = sceneRect.top + sceneRect.height * 0.32;
    dx = Math.round(mailboxX - window.innerWidth / 2);
    dy = Math.round(mailboxY - window.innerHeight / 2);
  }

  santaPostcard.style.setProperty('--postcard-start-x', `${dx}px`);
  santaPostcard.style.setProperty('--postcard-start-y', `${dy}px`);

  postcardModal.classList.remove('is-open');
  postcardModal.hidden = false;
  document.body.classList.add('modal-open');
  void santaPostcard.offsetWidth;
  postcardModal.classList.add('is-open');

  soundEngine.playMagicChimes();
  closePostcardBtn.focus();
}

function cerrarPostalSanta() {
  postcardModal.classList.remove('is-open');
  postcardModal.hidden = true;
  scenePanel.classList.remove('is-mobile-fullscreen');
  document.body.classList.remove('modal-open');
  actualizarEscenaPorEscritura(false);
  if (pendingScrollToNewLetter) {
    pendingScrollToNewLetter = false;
    scrollHaciaNuevaCarta();
  }
}

function cancelarAnimacionEnvio() {
  if (climbRafId) {
    cancelAnimationFrame(climbRafId);
    climbRafId = null;
  }
  clearTimeout(mailEnterTimeoutId);
  clearTimeout(deliverResetTimeoutId);
  clearTimeout(postcardTimeoutId);
  clearTimeout(goblinCelebracionTimeoutId);
  mailEnterTimeoutId = null;
  deliverResetTimeoutId = null;
  postcardTimeoutId = null;
  goblinCelebracionTimeoutId = null;
  goblinCelebrandoEnvio = false;
  elfActor.classList.remove('is-climbing-to-mailbox', 'is-delivering');
  mailFly.classList.remove('is-flying');
  animandoEnvio = false;
  scenePanel.classList.remove('is-mobile-fullscreen');
  document.body.classList.remove('modal-open');
  reiniciarElfoAlPie();
  actualizarEstadoGrinch(false);
  actualizarEscenaPorEscritura(false);
}

function reproducirAnimacionEnvio() {
  return new Promise((resolve) => {
    animandoEnvio = true;
    if (climbRafId) {
      cancelAnimationFrame(climbRafId);
      climbRafId = null;
    }
    clearTimeout(mailEnterTimeoutId);
    clearTimeout(deliverResetTimeoutId);
    clearTimeout(postcardTimeoutId);
    clearTimeout(goblinCelebracionTimeoutId);

    if (mobileMediaQuery.matches) {
      abrirEscenaMovil();
    }

    reiniciarElfoAlPie();
    void elfActor.offsetWidth;

    sceneStatus.textContent = 'Subiendo la escalera hacia el buzón...';
    elfActor.classList.add('is-climbing-to-mailbox');
    soundEngine.playWhooshClimb(CLIMB_DURATION_MS / 1000);

    const startTime = performance.now();

    const onMailEnteredMailbox = () => {
      clearTimeout(mailEnterTimeoutId);
      mailEnterTimeoutId = null;

      sceneStatus.textContent = '¡Carta depositada en el buzón!';
      soundEngine.playVictoryFanfare();
      lanzarFuegosArtificiales();

      goblinCelebrandoEnvio = true;
      actualizarEstadoGrinch(false);
      goblinCelebracionTimeoutId = setTimeout(() => {
        goblinCelebrandoEnvio = false;
        actualizarEstadoGrinch(false);
      }, CELEBRATION_DURATION_MS);

      deliverResetTimeoutId = setTimeout(() => {
        elfActor.classList.remove('is-delivering');
        mailFly.classList.remove('is-flying');
        animandoEnvio = false;
        lastWalkCharCount = 0;
        reiniciarElfoAlPie();
        actualizarEscenaPorEscritura(false);
        resolve();
      }, CELEBRATION_DURATION_MS);
    };

    const onArriveTop = () => {
      climbRafId = null;
      moverElfoAProgreso(1);
      elfActor.classList.remove('is-climbing-to-mailbox');

      sceneStatus.textContent = 'Depositando la carta en el buzón...';
      elfActor.classList.add('is-delivering');
      mailFly.classList.remove('is-flying');
      void mailFly.offsetWidth;

      let mailEntered = false;
      const handleMailEntered = () => {
        if (mailEntered) return;
        mailEntered = true;
        mailFly.removeEventListener('animationend', handleMailEntered);
        onMailEnteredMailbox();
      };

      mailFly.addEventListener('animationend', handleMailEntered, { once: true });
      mailEnterTimeoutId = setTimeout(handleMailEntered, 700);
      mailFly.classList.add('is-flying');
    };

    const stepClimb = (now) => {
      const elapsed = now - startTime;
      const progreso = Math.min(1, elapsed / CLIMB_DURATION_MS);
      moverElfoAProgreso(progreso);

      if (progreso < 1) {
        climbRafId = requestAnimationFrame(stepClimb);
      } else {
        onArriveTop();
      }
    };

    climbRafId = requestAnimationFrame(stepClimb);
  });
}

function mostrarFeedback(mensaje, esExito = false) {
  feedbackEl.textContent = mensaje;
  feedbackEl.classList.toggle('ok', esExito);
}

cartaInput.addEventListener('input', () => actualizarEscenaPorEscritura(true));
[nombreInput, ciudadInput].forEach((inputEl) => {
  inputEl.addEventListener('input', () => {
    if (!animandoEnvio) {
      reiniciarElfoAlPie();
    }
  });
});
form.addEventListener('reset', () => {
  if (!animandoEnvio) {
    setTimeout(() => {
      actualizarEscenaPorEscritura(false);
      actualizarEstadoGrinch(false);
    }, 0);
  }
});
form.querySelectorAll('input[name="comportamiento"]').forEach((radio) => {
  radio.addEventListener('change', () => actualizarEstadoGrinch(true));
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  mostrarFeedback('');

  const payload = {
    nombre: nombreInput.value.trim(),
    ciudad: ciudadInput.value.trim(),
    comportamiento: obtenerComportamientoActual(),
    carta: cartaInput.value.trim(),
  };

  if (!payload.nombre || !payload.ciudad || !payload.carta) {
    mostrarFeedback('Completa tu nombre, ciudad/país y tu carta antes de enviar.');
    return;
  }

  submitBtn.disabled = true;
  submitBtn.querySelector('.btn-label').textContent = 'Enviando al Polo Norte...';
  scrollHaciaEscena();

  try {
    const envioPromise = (async () => {
      const response = await fetch('/api/cartas', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'No se pudo enviar la carta.');
      }
      return data.carta;
    })();

    const animacionPromise = reproducirAnimacionEnvio();
    const [cartaGuardada] = await Promise.all([envioPromise, animacionPromise]);

    nombreInput.value = '';
    ciudadInput.value = '';
    cartaInput.value = '';
    charCounter.textContent = `0 / ${MAX_CHARS}`;
    charCounter.classList.remove('near-limit');

    cartasCache.unshift(cartaGuardada);
    renderizarCartas();
    pendingScrollToNewLetter = true;

    abrirPostalSanta(cartaGuardada);
    if (!mobileMediaQuery.matches) {
      scrollHaciaNuevaCarta();
    }
    mostrarFeedback('¡Carta enviada! Santa ya respondió abajo.', true);
  } catch (err) {
    cancelarAnimacionEnvio();
    mostrarFeedback(
      err?.message && err.message !== 'Failed to fetch'
        ? err.message
        : 'Error de conexión con el taller de Santa. Intenta de nuevo.'
    );
  } finally {
    submitBtn.disabled = false;
    submitBtn.querySelector('.btn-label').textContent = 'Enviar al Polo Norte';
  }
});

closePostcardBtn.addEventListener('click', cerrarPostalSanta);
postcardModal.addEventListener('click', (event) => {
  if (event.target === postcardModal) {
    cerrarPostalSanta();
  }
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !postcardModal.hidden) {
    cerrarPostalSanta();
  }
});

actualizarEstadoGrinch(false);
actualizarEscenaPorEscritura(false);
cargarCartasIniciales();
