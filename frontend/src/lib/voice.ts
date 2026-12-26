import type { TtsVoice } from "@/lib/types";

export const TTS_VOICE_OPTIONS: Array<{ id: TtsVoice; label: string }> = [
  { id: "en-GB-SoniaNeural", label: "E.D.I.T.H. (UK Neural)" },
  { id: "en-GB-RyanNeural", label: "J.A.R.V.I.S. (UK Neural)" },
  { id: "en-US-JennyNeural", label: "Aria/Jenny (US Neural)" },
  { id: "en-US-GuyNeural", label: "Guy (US Neural)" },
  { id: "en-IN-NeerjaNeural", label: "Neerja (IN Neural)" },
];

let currentAudio: HTMLAudioElement | null = null;
let currentObjectUrl: string | null = null;
let activePlaySeq = 0;

export function playHudChime(enabled: boolean, kind: "wake" | "lock" = "wake") {
  if (!enabled || typeof window === "undefined") return;
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    const now = ctx.currentTime;
    if (kind === "wake") {
      osc.frequency.setValueAtTime(680, now);
      osc.frequency.exponentialRampToValueAtTime(1040, now + 0.09);
    } else {
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.exponentialRampToValueAtTime(1320, now + 0.11);
    }
    gain.gain.setValueAtTime(0.06, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.15);
    setTimeout(() => void ctx.close().catch(() => {}), 220);
  } catch {
    // Ignore autoplay / audio context restrictions
  }
}

export function stopAllSpeech() {
  activePlaySeq += 1;
  if (currentAudio) {
    try {
      currentAudio.pause();
      currentAudio.currentTime = 0;
    } catch {
      // ignore
    }
    currentAudio = null;
  }
  if (currentObjectUrl) {
    URL.revokeObjectURL(currentObjectUrl);
    currentObjectUrl = null;
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
}

function cleanTextForSpeech(text: string): string {
  return text
    .replace(/\[\[\d+\]\]/g, "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[#*_`>|]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 900);
}

function speakBrowserFallback(
  cleanText: string,
  voice: TtsVoice,
  seq: number,
  onStart?: () => void,
  onEnd?: () => void
) {
  if (typeof window === "undefined" || !("speechSynthesis" in window) || seq !== activePlaySeq) {
    onEnd?.();
    return;
  }
  const utt = new SpeechSynthesisUtterance(cleanText);
  const targetLang = voice.startsWith("en-GB")
    ? "en-GB"
    : voice.startsWith("en-IN")
    ? "en-IN"
    : "en-US";
  const voices = window.speechSynthesis.getVoices();
  const preferred = voices.find((v) => v.lang.startsWith(targetLang)) || voices.find((v) => v.lang.startsWith("en"));
  if (preferred) utt.voice = preferred;
  utt.rate = 1.05;
  utt.pitch = 0.98;
  utt.onstart = () => {
    if (seq === activePlaySeq) onStart?.();
  };
  utt.onend = () => {
    if (seq === activePlaySeq) onEnd?.();
  };
  utt.onerror = () => {
    if (seq === activePlaySeq) onEnd?.();
  };
  onStart?.();
  window.speechSynthesis.speak(utt);
}

export async function speakNeuralOrBrowser(
  text: string,
  opts: {
    apiBase: string;
    voice: TtsVoice;
    onStart?: () => void;
    onEnd?: () => void;
  }
) {
  const clean = cleanTextForSpeech(text);
  if (!clean) {
    opts.onEnd?.();
    return;
  }
  stopAllSpeech();
  const seq = activePlaySeq;

  try {
    const resp = await fetch(`${opts.apiBase}/api/tts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: clean,
        voice: opts.voice,
        rate: "+6%",
      }),
    });
    if (seq !== activePlaySeq) return;
    if (!resp.ok) {
      throw new Error(`TTS HTTP ${resp.status}`);
    }
    const blob = await resp.blob();
    if (seq !== activePlaySeq) return;

    const url = URL.createObjectURL(blob);
    currentObjectUrl = url;
    const audio = new Audio(url);
    currentAudio = audio;

    audio.onended = () => {
      if (currentObjectUrl === url) {
        URL.revokeObjectURL(url);
        currentObjectUrl = null;
      }
      if (currentAudio === audio) {
        currentAudio = null;
      }
      if (seq === activePlaySeq) {
        opts.onEnd?.();
      }
    };
    audio.onerror = () => {
      if (seq === activePlaySeq) {
        speakBrowserFallback(clean, opts.voice, seq, opts.onStart, opts.onEnd);
      }
    };

    opts.onStart?.();
    await audio.play();
  } catch {
    if (seq === activePlaySeq) {
      speakBrowserFallback(clean, opts.voice, seq, opts.onStart, opts.onEnd);
    }
  }
}
