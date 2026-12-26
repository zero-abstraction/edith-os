"use client";

import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { Camera, CameraOff, Crosshair, ScanEye, ScanText, Upload, UserPlus } from "lucide-react";
import type { TargetProfile } from "@/lib/types";

export interface HudViewportHandle {
  captureFaceForEnroll: () => Promise<{ descriptor: number[]; avatarDataUrl: string | null }>;
  runOcrScan: () => Promise<string[]>;
}

interface HudViewportProps {
  targets: TargetProfile[];
  autoLock: boolean;
  scanning: boolean;
  lensBusy: boolean;
  activeTargetName: string | null;
  onOpticalLock: (target: TargetProfile, confidence: number) => void;
  onOpenEnroll: () => void;
  onVisualLookup: (imageDataUrl: string) => void;
  onOcrResult: (lines: string[]) => void;
}

const CDN_MODEL_URL = "https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model";

function euclideanDistance(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 999;
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = a[i] - b[i];
    sum += d * d;
  }
  return Math.sqrt(sum);
}

export const HudViewport = forwardRef<HudViewportHandle, HudViewportProps>(function HudViewport(
  {
    targets,
    autoLock,
    scanning,
    lensBusy,
    activeTargetName,
    onOpticalLock,
    onOpenEnroll,
    onVisualLookup,
    onOcrResult,
  },
  ref
) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const faceApiRef = useRef<any>(null);
  const lastDescriptorRef = useRef<number[]>([]);
  const lastFaceBoxRef = useRef<{ x: number; y: number; width: number; height: number } | null>(null);
  const lastLockNameRef = useRef<string | null>(null);
  const steadyFramesRef = useRef<number>(0);

  const [camActive, setCamActive] = useState(false);
  const [camError, setCamError] = useState<string | null>(null);
  const [uploadedSrc, setUploadedSrc] = useState<string | null>(null);
  const [modelsReady, setModelsReady] = useState(false);
  const [modelStatus, setModelStatus] = useState("Loading Vision Engine...");
  const [faceCount, setFaceCount] = useState(0);
  const [matchedInfo, setMatchedInfo] = useState<{ name: string; confidence: number } | null>(null);
  const [ocrBusy, setOcrBusy] = useState(false);

  const loadFaceModels = useCallback(async () => {
    try {
      const faceapi = await import("@vladmandic/face-api");
      faceApiRef.current = faceapi;
      const loadFrom = async (baseUrl: string) => {
        await Promise.all([
          faceapi.nets.tinyFaceDetector.loadFromUri(baseUrl),
          faceapi.nets.faceLandmark68Net.loadFromUri(baseUrl),
          faceapi.nets.faceRecognitionNet.loadFromUri(baseUrl),
        ]);
      };
      try {
        await loadFrom("/models");
      } catch {
        await loadFrom(CDN_MODEL_URL);
      }
      setModelsReady(true);
      setModelStatus("VISION MATRIX ONLINE");
    } catch (err) {
      setModelStatus("VISION STANDBY (MANUAL/OCR READY)");
      console.warn("Face-api model load fallback:", err);
    }
  }, []);

  useEffect(() => {
    void loadFaceModels();
  }, [loadFaceModels]);

  const stopCamera = useCallback(() => {
    const vid = videoRef.current;
    if (vid && vid.srcObject) {
      const stream = vid.srcObject as MediaStream;
      stream.getTracks().forEach((t) => t.stop());
      vid.srcObject = null;
    }
    setCamActive(false);
  }, []);

  const startCamera = useCallback(async () => {
    setUploadedSrc(null);
    setCamError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setCamActive(true);
    } catch (err) {
      setCamError(err instanceof Error ? err.message : "Camera unavailable — drop a photo or use voice/preset.");
      setCamActive(false);
    }
  }, []);

  useEffect(() => {
    void startCamera();
    return () => stopCamera();
  }, [startCamera, stopCamera]);

  const getActiveFrameElement = useCallback((): HTMLVideoElement | HTMLImageElement | null => {
    if (uploadedSrc && imageRef.current && imageRef.current.complete) {
      return imageRef.current;
    }
    if (camActive && videoRef.current && videoRef.current.readyState >= 2) {
      return videoRef.current;
    }
    return null;
  }, [camActive, uploadedSrc]);

  const grabSnapshotDataUrl = useCallback(
    (cropToFace = false): string | null => {
      const el = getActiveFrameElement();
      if (!el) return null;
      const w = el instanceof HTMLVideoElement ? el.videoWidth : el.naturalWidth;
      const h = el instanceof HTMLVideoElement ? el.videoHeight : el.naturalHeight;
      if (!w || !h) return null;
      const off = document.createElement("canvas");
      const box = cropToFace ? lastFaceBoxRef.current : null;
      if (box && box.width > 20 && box.height > 20) {
        const padX = box.width * 0.4;
        const padY = box.height * 0.45;
        const sx = Math.max(0, box.x - padX);
        const sy = Math.max(0, box.y - padY);
        const sw = Math.min(w - sx, box.width + padX * 2);
        const sh = Math.min(h - sy, box.height + padY * 2);
        off.width = Math.min(sw, 560);
        off.height = Math.round((sh / sw) * off.width);
        const ctx = off.getContext("2d");
        if (!ctx) return null;
        ctx.drawImage(el, sx, sy, sw, sh, 0, 0, off.width, off.height);
      } else {
        off.width = Math.min(w, 640);
        off.height = Math.round((h / w) * off.width);
        const ctx = off.getContext("2d");
        if (!ctx) return null;
        ctx.drawImage(el, 0, 0, off.width, off.height);
      }
      return off.toDataURL("image/jpeg", 0.85);
    },
    [getActiveFrameElement]
  );

  useImperativeHandle(
    ref,
    () => ({
      captureFaceForEnroll: async () => {
        const faceapi = faceApiRef.current;
        const el = getActiveFrameElement();
        let descriptor = lastDescriptorRef.current;
        if (faceapi && el && modelsReady) {
          try {
            const det = await faceapi
              .detectSingleFace(el, new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.45 }))
              .withFaceLandmarks()
              .withFaceDescriptor();
            if (det?.descriptor) {
              descriptor = Array.from(det.descriptor as Float32Array);
              lastDescriptorRef.current = descriptor;
            }
          } catch {
            // Keep last captured descriptor if live detect fails momentarily
          }
        }
        return {
          descriptor: descriptor || [],
          avatarDataUrl: grabSnapshotDataUrl(),
        };
      },
      runOcrScan: async () => {
        const dataUrl = grabSnapshotDataUrl();
        if (!dataUrl) return [];
        setOcrBusy(true);
        try {
          const { createWorker } = await import("tesseract.js");
          const worker = await createWorker("eng");
          const {
            data: { text },
          } = await worker.recognize(dataUrl);
          await worker.terminate();
          const lines = text
            .split(/\r?\n/)
            .map((l) => l.replace(/[^A-Za-z0-9 .,@&'-]/g, " ").trim())
            .filter((l) => l.length >= 3);
          return lines.slice(0, 6);
        } finally {
          setOcrBusy(false);
        }
      },
    }),
    [getActiveFrameElement, grabSnapshotDataUrl, modelsReady]
  );

  // Real-time AR reticle + landmark + local face match loop
  useEffect(() => {
    let cancelled = false;
    let angle = 0;

    const tick = async () => {
      if (cancelled) return;
      const canvas = canvasRef.current;
      const el = getActiveFrameElement();
      const faceapi = faceApiRef.current;

      if (canvas && el && faceapi && modelsReady) {
        const cw = canvas.clientWidth || 640;
        const ch = canvas.clientHeight || 420;
        if (canvas.width !== cw || canvas.height !== ch) {
          canvas.width = cw;
          canvas.height = ch;
        }
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.clearRect(0, 0, cw, ch);
          try {
            const dets = await faceapi
              .detectAllFaces(el, new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.42 }))
              .withFaceLandmarks()
              .withFaceDescriptors();

            setFaceCount(dets.length);
            lastFaceBoxRef.current = dets[0]
              ? {
                  x: dets[0].detection.box.x,
                  y: dets[0].detection.box.y,
                  width: dets[0].detection.box.width,
                  height: dets[0].detection.box.height,
                }
              : null;
            const natW = el instanceof HTMLVideoElement ? el.videoWidth : el.naturalWidth;
            const natH = el instanceof HTMLVideoElement ? el.videoHeight : el.naturalHeight;
            const scale = Math.max(cw / (natW || 1), ch / (natH || 1));
            const offX = (cw - natW * scale) / 2;
            const offY = (ch - natH * scale) / 2;

            let bestMatch: { target: TargetProfile; conf: number } | null = null;

            for (const d of dets) {
              const box = d.detection.box;
              const x = box.x * scale + offX;
              const y = box.y * scale + offY;
              const w = box.width * scale;
              const h = box.height * scale;
              const desc = Array.from(d.descriptor as Float32Array);
              lastDescriptorRef.current = desc;

              let localName = "UNIDENTIFIED";
              let localConf = 0;
              let color = "#f59e0b";

              for (const t of targets) {
                if (!t.descriptor || t.descriptor.length !== desc.length) continue;
                const dist = euclideanDistance(desc, t.descriptor);
                if (dist < 0.49) {
                  const conf = Math.max(0.51, Math.min(0.99, 1 - dist * 0.72));
                  if (!bestMatch || conf > bestMatch.conf) {
                    bestMatch = { target: t, conf };
                  }
                  if (conf > localConf) {
                    localConf = conf;
                    localName = t.name.toUpperCase();
                    color = "#22d3ee";
                  }
                }
              }

              // 4-corner E.D.I.T.H. brackets
              const arm = Math.max(16, Math.min(w, h) * 0.22);
              ctx.strokeStyle = color;
              ctx.lineWidth = 2.5;
              ctx.shadowColor = color;
              ctx.shadowBlur = 10;

              ctx.beginPath();
              // Top-left
              ctx.moveTo(x, y + arm);
              ctx.lineTo(x, y);
              ctx.lineTo(x + arm, y);
              // Top-right
              ctx.moveTo(x + w - arm, y);
              ctx.lineTo(x + w, y);
              ctx.lineTo(x + w, y + arm);
              // Bottom-right
              ctx.moveTo(x + w, y + h - arm);
              ctx.lineTo(x + w, y + h);
              ctx.lineTo(x + w - arm, y + h);
              // Bottom-left
              ctx.moveTo(x + arm, y + h);
              ctx.lineTo(x, y + h);
              ctx.lineTo(x, y + h - arm);
              ctx.stroke();

              // Rotating targeting ring inside top-right corner
              angle += 0.18;
              ctx.save();
              ctx.translate(x + w + 18, y + 18);
              ctx.rotate(angle);
              ctx.strokeStyle = color;
              ctx.lineWidth = 1.5;
              ctx.setLineDash([4, 4]);
              ctx.beginPath();
              ctx.arc(0, 0, 11, 0, Math.PI * 2);
              ctx.stroke();
              ctx.restore();

              // Subtle facial landmark points
              ctx.shadowBlur = 0;
              ctx.fillStyle = "rgba(34, 211, 238, 0.52)";
              for (const pt of d.landmarks.positions) {
                ctx.fillRect(pt.x * scale + offX, pt.y * scale + offY, 2, 2);
              }

              // Label pill above box
              const label =
                localConf > 0
                  ? `LOCK // ${localName} ${(localConf * 100).toFixed(1)}%`
                  : "SUBJECT DETECTED // CLICK ENROLL OR OCR";
              ctx.font = "600 11px ui-monospace, monospace";
              const tw = ctx.measureText(label).width + 14;
              ctx.fillStyle = "rgba(4, 10, 24, 0.86)";
              ctx.fillRect(x, Math.max(4, y - 24), tw, 20);
              ctx.strokeStyle = color;
              ctx.lineWidth = 1;
              ctx.strokeRect(x, Math.max(4, y - 24), tw, 20);
              ctx.fillStyle = color;
              ctx.fillText(label, x + 7, Math.max(18, y - 10));
            }

            if (bestMatch) {
              setMatchedInfo({ name: bestMatch.target.name, confidence: bestMatch.conf });
              if (autoLock && !scanning) {
                if (lastLockNameRef.current === bestMatch.target.name) {
                  steadyFramesRef.current += 1;
                } else {
                  steadyFramesRef.current = 1;
                  lastLockNameRef.current = bestMatch.target.name;
                }
                if (steadyFramesRef.current === 4 && activeTargetName !== bestMatch.target.name) {
                  onOpticalLock(bestMatch.target, bestMatch.conf);
                }
              }
            } else {
              setMatchedInfo(null);
              steadyFramesRef.current = 0;
            }
          } catch {
            // Skip frame on transient video resize
          }
        }
      } else if (canvas) {
        const ctx = canvas.getContext("2d");
        ctx?.clearRect(0, 0, canvas.width, canvas.height);
        setFaceCount(0);
      }

      if (!cancelled) {
        setTimeout(() => void tick(), 220);
      }
    };

    const timer = setTimeout(() => void tick(), 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activeTargetName, autoLock, getActiveFrameElement, modelsReady, onOpticalLock, scanning, targets]);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    stopCamera();
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setUploadedSrc(reader.result);
      }
    };
    reader.readAsDataURL(f);
  };

  const handleOcrClick = async () => {
    const el = getActiveFrameElement();
    if (!el) return;
    setOcrBusy(true);
    try {
      const { createWorker } = await import("tesseract.js");
      const dataUrl = grabSnapshotDataUrl();
      if (!dataUrl) return;
      const worker = await createWorker("eng");
      const {
        data: { text },
      } = await worker.recognize(dataUrl);
      await worker.terminate();
      const lines = text
        .split(/\r?\n/)
        .map((l) => l.replace(/[^A-Za-z0-9 .,@&'-]/g, " ").trim())
        .filter((l) => l.length >= 3);
      onOcrResult(lines.slice(0, 6));
    } finally {
      setOcrBusy(false);
    }
  };

  return (
    <div className="hud-glass relative overflow-hidden rounded-2xl">
      {/* Top optical telemetry strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cyan-500/20 bg-slate-950/70 px-3.5 py-2 font-mono text-[11px]">
        <div className="flex items-center gap-2">
          <span
            className={`h-2 w-2 rounded-full ${
              camActive || uploadedSrc ? "animate-pulse bg-emerald-400" : "bg-amber-400"
            }`}
          />
          <span className="text-cyan-300">{modelStatus}</span>
          <span className="text-slate-500">|</span>
          <span className="text-slate-300">
            FACES: <strong className="text-cyan-300">{faceCount}</strong>
          </span>
          {matchedInfo && (
            <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 text-cyan-200">
              {matchedInfo.name} {(matchedInfo.confidence * 100).toFixed(0)}%
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => (camActive ? stopCamera() : void startCamera())}
            className="flex items-center gap-1 rounded-md border border-cyan-500/30 bg-cyan-500/10 px-2 py-1 text-cyan-200 hover:bg-cyan-500/20"
          >
            {camActive ? <CameraOff className="h-3.5 w-3.5" /> : <Camera className="h-3.5 w-3.5" />}
            {camActive ? "CAM OFF" : "CAM ON"}
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900/80 px-2 py-1 text-slate-200 hover:border-cyan-400/50 hover:text-cyan-200"
          >
            <Upload className="h-3.5 w-3.5" />
            PHOTO
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handleFileUpload}
          />

          <button
            type="button"
            onClick={() => {
              const snap = grabSnapshotDataUrl(true);
              if (snap) onVisualLookup(snap);
            }}
            disabled={lensBusy || (!camActive && !uploadedSrc)}
            title="Reverse-search cropped face via Google Lens + SerpAPI"
            className="flex items-center gap-1 rounded-md border border-violet-400/50 bg-violet-500/15 px-2 py-1 text-violet-200 hover:bg-violet-500/25 disabled:opacity-40"
          >
            <ScanEye className="h-3.5 w-3.5" />
            {lensBusy ? "LENS..." : "FACE LOOKUP"}
          </button>

          <button
            type="button"
            onClick={() => void handleOcrClick()}
            disabled={ocrBusy || (!camActive && !uploadedSrc)}
            className="flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-amber-200 hover:bg-amber-500/20 disabled:opacity-40"
          >
            <ScanText className="h-3.5 w-3.5" />
            {ocrBusy ? "OCR..." : "BADGE OCR"}
          </button>

          <button
            type="button"
            onClick={onOpenEnroll}
            className="flex items-center gap-1 rounded-md bg-cyan-400 px-2.5 py-1 font-semibold text-slate-950 hover:bg-cyan-300"
          >
            <UserPlus className="h-3.5 w-3.5" />
            ENROLL
          </button>
        </div>
      </div>

      {/* Main optical lens viewport */}
      <div className="relative aspect-video w-full overflow-hidden bg-slate-950">
        {uploadedSrc ? (
          <img
            ref={imageRef}
            src={uploadedSrc}
            alt="Uploaded frame"
            className="h-full w-full object-cover"
          />
        ) : (
          <video
            ref={videoRef}
            playsInline
            muted
            className={`h-full w-full object-cover ${camActive ? "opacity-100" : "opacity-0"}`}
          />
        )}

        {/* Standby holographic radar when cam off and no uploaded image */}
        {!camActive && !uploadedSrc && (
          <div className="hud-grid absolute inset-0 flex flex-col items-center justify-center p-6 text-center">
            <div className="relative flex h-28 w-28 items-center justify-center">
              <div className="animate-radar absolute inset-0 rounded-full border border-dashed border-cyan-400/50" />
              <div className="absolute inset-3 rounded-full border border-cyan-400/30" />
              <Crosshair className="h-8 w-8 text-cyan-300" />
            </div>
            <p className="mt-4 font-mono text-xs uppercase tracking-widest text-cyan-300">
              OPTICAL SENSOR IN STANDBY
            </p>
            <p className="mt-1 max-w-sm text-xs text-slate-400">
              {camError ||
                "Enable CAM ON, drop a photo, or select any preset / voice target below to fire the live You.com OSINT pipeline."}
            </p>
          </div>
        )}

        {/* Subtle HUD grid + scanlines + reticle canvas */}
        <div className="hud-scanlines pointer-events-none absolute inset-0" />
        <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full" />

        {/* Corner framing marks */}
        <div className="pointer-events-none absolute left-3 top-3 h-5 w-5 border-l-2 border-t-2 border-cyan-400/60" />
        <div className="pointer-events-none absolute right-3 top-3 h-5 w-5 border-r-2 border-t-2 border-cyan-400/60" />
        <div className="pointer-events-none absolute bottom-3 left-3 h-5 w-5 border-b-2 border-l-2 border-cyan-400/60" />
        <div className="pointer-events-none absolute bottom-3 right-3 h-5 w-5 border-b-2 border-r-2 border-cyan-400/60" />
      </div>
    </div>
  );
});
