"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { Html5Qrcode } from "html5-qrcode";

interface QrScannerProps {
  onScan: (decodedText: string) => void;
}

function playScanBeep(context: AudioContext | null) {
  if (!context) {
    return;
  }

  const playTone = () => {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.value = 1046;
    gain.gain.value = 0.075;
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.09);
  };

  if (context.state === "suspended") {
    void context.resume().then(playTone).catch((error: unknown) => {
      console.error("Could not resume scan audio.", error);
    });
    return;
  }

  playTone();
}

export function QrScanner({ onScan }: QrScannerProps) {
  const regionId = `qr-reader-${useId().replace(/:/g, "")}`;
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const lastScanRef = useRef<{ text: string; scannedAt: number } | null>(null);
  const mountedRef = useRef(true);
  const onScanRef = useRef(onScan);
  const [isRunning, setIsRunning] = useState(false);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
      const scanner = scannerRef.current;
      const audioContext = audioContextRef.current;
      scannerRef.current = null;
      audioContextRef.current = null;

      if (scanner?.isScanning) {
        void scanner
          .stop()
          .then(() => scanner.clear())
          .catch((error: unknown) => {
            console.error("Could not stop the QR scanner.", error);
          });
      }

      if (audioContext && audioContext.state !== "closed") {
        void audioContext.close().catch((error: unknown) => {
          console.error("Could not close scan audio.", error);
        });
      }
    };
  }, []);

  async function startScanner() {
    if (scannerRef.current) {
      return;
    }

    setErrorMessage(null);

    try {
      const { Html5Qrcode, Html5QrcodeSupportedFormats } =
        await import("html5-qrcode");
      const scanner = new Html5Qrcode(regionId, {
        formatsToSupport: [
          Html5QrcodeSupportedFormats.QR_CODE,
          Html5QrcodeSupportedFormats.CODE_128,
        ],
        verbose: false,
      });
      scannerRef.current = scanner;

      const continuousFocusConstraint: MediaTrackConstraintSet & {
        focusMode: "continuous";
      } = { focusMode: "continuous" };
      const cameraConstraints: MediaTrackConstraints = {
        facingMode: { ideal: "environment" },
        advanced: [continuousFocusConstraint],
      };

      const AudioContextConstructor = window.AudioContext;
      if (AudioContextConstructor && !audioContextRef.current) {
        audioContextRef.current = new AudioContextConstructor();
        void audioContextRef.current.resume().catch((error: unknown) => {
          console.error("Could not enable scan audio.", error);
        });
      }

      await scanner.start(
        { facingMode: "environment" },
        {
          fps: 10,
          qrbox: 240,
          aspectRatio: 1,
          videoConstraints: cameraConstraints,
        },
        (decodedText) => {
          const text = decodedText.trim();
          const now = Date.now();
          const lastScan = lastScanRef.current;

          if (
            !text ||
            (lastScan?.text === text && now - lastScan.scannedAt < 1500)
          ) {
            return;
          }

          lastScanRef.current = { text, scannedAt: now };
          playScanBeep(audioContextRef.current);
          if (typeof navigator !== "undefined" && "vibrate" in navigator) {
            navigator.vibrate(70);
          }
          onScanRef.current(text);
        },
        () => {
          // A frame without a barcode is expected while scanning.
        },
      );

      if (!mountedRef.current) {
        if (scanner.isScanning) {
          await scanner.stop();
        }
        scanner.clear();
        return;
      }

      setIsRunning(true);
      setTorchAvailable(
        scanner.getRunningTrackCameraCapabilities().torchFeature().isSupported(),
      );
    } catch (error) {
      const scanner = scannerRef.current;
      scannerRef.current = null;
      if (scanner && !scanner.isScanning) {
        scanner.clear();
      }
      if (mountedRef.current) {
        setIsRunning(false);
        setErrorMessage(
          error instanceof Error
            ? error.message
            : "Could not start the camera. Check camera permissions and try again.",
        );
      }
    }
  }

  async function stopScanner() {
    const scanner = scannerRef.current;
    if (!scanner) {
      return;
    }

    setErrorMessage(null);
    try {
      if (scanner.isScanning) {
        await scanner.stop();
      }
      scanner.clear();
      scannerRef.current = null;
      setIsRunning(false);
      setTorchOn(false);
      setTorchAvailable(false);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Could not stop the camera.",
      );
    }
  }

  async function toggleTorch() {
    const scanner = scannerRef.current;
    if (!scanner) {
      return;
    }

    try {
      const torch = scanner.getRunningTrackCameraCapabilities().torchFeature();
      if (!torch.isSupported()) {
        setTorchAvailable(false);
        setErrorMessage("Flashlight isn't available on this camera.");
        return;
      }

      const nextState = !torchOn;
      await torch.apply(nextState);
      setTorchOn(nextState);
      setErrorMessage(null);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Could not change flashlight.",
      );
    }
  }

  return (
    <section className="overflow-hidden rounded-3xl border border-slate-200 bg-white p-3 shadow-sm">
      <div className="relative min-h-64 overflow-hidden rounded-2xl bg-slate-950">
        <div
          id={regionId}
          className="mx-auto min-h-64 w-full max-w-sm overflow-hidden"
          aria-label="QR and barcode camera"
        />
        {!isRunning && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-slate-950 px-5 text-center text-white">
            <span className="text-sm text-slate-300">
              Scan a saree tag / చీర ట్యాగ్ స్కాన్ చేయండి
            </span>
            <button
              type="button"
              onClick={() => void startScanner()}
              className="min-h-12 rounded-xl bg-white px-5 py-3 text-sm font-semibold text-slate-900 transition hover:bg-slate-100"
            >
              Open camera / కెమెరా తెరవండి
            </button>
          </div>
        )}
      </div>

      <div className="mt-3 flex items-center justify-between gap-3">
        <p className="text-xs font-medium text-slate-500">
          {isRunning
            ? "Camera ready / కెమెరా సిద్ధంగా ఉంది"
            : "QR + Code 128 / QR + కోడ్ 128"}
        </p>
        {isRunning && (
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void toggleTorch()}
              disabled={!torchAvailable}
              className="min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-semibold text-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
              aria-pressed={torchOn}
            >
              {torchOn ? "Flash on / ఫ్లాష్ ఆన్" : "Flash / ఫ్లాష్"}
            </button>
            <button
              type="button"
              onClick={() => void stopScanner()}
              className="min-h-11 rounded-xl border border-slate-200 px-3 text-sm font-semibold text-slate-700"
            >
              Stop / ఆపు
            </button>
          </div>
        )}
      </div>

      {errorMessage && (
        <p role="alert" className="mt-2 text-sm text-rose-700">
          {errorMessage}
        </p>
      )}
    </section>
  );
}
