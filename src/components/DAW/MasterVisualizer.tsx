import React, { useRef, useEffect, useState } from 'react';
import * as Tone from 'tone';
import { subscribeFrame } from '../../lib/ticker';

export function MasterVisualizer() {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [mode, setMode] = useState<'waveform' | 'fft'>('waveform');

    useEffect(() => {
        const canvas = canvasRef.current;
        const host = canvas?.parentElement;
        if (!canvas || !host) return;
        const analyser = new Tone.Analyser(mode, 128);
        Tone.getDestination().connect(analyser);
        let unsubscribe: (() => void) | null = null;

        const draw = () => {
            if (!canvasRef.current) return;
            const ctx = canvas.getContext('2d');
            if (!ctx) return;

            const values = analyser.getValue();
            
            ctx.clearRect(0, 0, canvas.width, canvas.height);
            
            if (mode === 'waveform') {
                ctx.beginPath();
                ctx.strokeStyle = '#10b981'; // emerald-500
                ctx.lineWidth = 2;
                
                for (let i = 0; i < values.length; i++) {
                    const x = (i / values.length) * canvas.width;
                    const v = values[i] as number; 
                    // v is mostly between -1 and 1
                    const y = (0.5 - v * 0.5) * canvas.height;
                    
                    if (i === 0) ctx.moveTo(x, y);
                    else ctx.lineTo(x, y);
                }
                ctx.stroke();
            } else {
                ctx.fillStyle = '#10b981';
                const barWidth = canvas.width / values.length;
                for (let i = 0; i < values.length; i++) {
                    const x = i * barWidth;
                    const db = values[i] as number;
                    const normalized = Math.max(0, (db + 100) / 100);
                    const h = normalized * canvas.height;
                    ctx.fillRect(x, canvas.height - h, barWidth - 1, h);
                }
            }
        };

        const start = () => {
            if (unsubscribe) return;
            draw();
            unsubscribe = subscribeFrame(draw);
        };
        const stop = () => {
            unsubscribe?.();
            unsubscribe = null;
        };

        const observer = typeof IntersectionObserver !== 'undefined'
            ? new IntersectionObserver(entries => {
                if (entries.some(entry => entry.isIntersecting)) start();
                else stop();
            })
            : null;
        if (observer) observer.observe(host);
        else start();

        return () => {
            observer?.disconnect();
            stop();
            Tone.getDestination().disconnect(analyser);
            analyser.dispose();
        };
    }, [mode]);

    return (
        <div 
           className="relative group bg-neutral-200 dark:bg-neutral-900 border border-neutral-300 dark:border-neutral-700 w-48 h-8 flex-shrink-0 overflow-hidden cursor-pointer rounded grid place-items-center" 
           onClick={() => setMode(m => m === 'waveform' ? 'fft' : 'waveform')} 
           title={`Visualizer: ${mode.toUpperCase()} (Click to toggle)`}
        >
           <canvas ref={canvasRef} width={192} height={32} className="w-full h-full block" />
        </div>
    );
}
