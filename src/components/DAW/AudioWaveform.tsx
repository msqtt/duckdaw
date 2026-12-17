import React, { useEffect, useRef, useState } from 'react';
import { getWaveformData, sampleWaveform, type WaveformData } from '../../lib/waveformCache';

export function AudioWaveform({ url }: { url?: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [data, setData] = useState<WaveformData | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!url) {
      setData(null);
      return;
    }
    let cancelled = false;
    setFailed(false);
    getWaveformData(url)
      .then(result => { if (!cancelled) setData(result); })
      .catch(() => { if (!cancelled) { setData(null); setFailed(true); } });
    return () => { cancelled = true; };
  }, [url]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const draw = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const width = Math.max(1, Math.floor(rect.width * dpr));
      const height = Math.max(1, Math.floor(rect.height * dpr));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, width, height);
      if (!data) return;

      const envelope = sampleWaveform(data, width);
      const mid = height / 2;
      const color = getComputedStyle(canvas).color || 'currentColor';
      ctx.fillStyle = failed ? 'rgba(239,68,68,0.5)' : color;
      for (let x = 0; x < width; x++) {
        const top = mid - envelope.max[x] * mid * 0.95;
        const bottom = mid - envelope.min[x] * mid * 0.95;
        const h = Math.max(1, bottom - top);
        ctx.fillRect(x, top, 1, h);
      }
      ctx.globalAlpha = 0.35;
      ctx.fillRect(0, mid, width, 1);
      ctx.globalAlpha = 1;
    };

    draw();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [data, failed]);

  return (
    <canvas
      ref={canvasRef}
      className="w-full h-full block text-black/60 dark:text-white/80"
      aria-label={url ? 'Audio waveform' : 'No audio loaded'}
      title={url ? undefined : 'No audio loaded'}
    />
  );
}
