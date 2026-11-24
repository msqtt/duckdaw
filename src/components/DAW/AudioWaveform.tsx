import React, { useState, useEffect } from 'react';

// One shared context for all waveforms: browsers cap live AudioContexts (~6),
// and decodeAudioData works even while the context is suspended.
let sharedDecodeContext: AudioContext | null = null;
function getDecodeContext(): AudioContext {
   if (!sharedDecodeContext || sharedDecodeContext.state === 'closed') {
      sharedDecodeContext = new window.AudioContext();
   }
   return sharedDecodeContext;
}

const PLACEHOLDER_PEAKS = Array.from({ length: 80 }, () => 8);

export function AudioWaveform({ url }: { url?: string }) {
   const [peaks, setPeaks] = useState<number[]>(PLACEHOLDER_PEAKS);

   useEffect(() => {
       if (!url) {
           setPeaks(PLACEHOLDER_PEAKS);
           return;
       }

       let isCancelled = false;
       fetch(url)
         .then(res => {
             if (!res.ok) throw new Error(`Failed to fetch audio: ${res.status}`);
             return res.arrayBuffer();
         })
         .then(buf => getDecodeContext().decodeAudioData(buf))
         .then(audioBuf => {
             if (isCancelled) return;
             const channelData = audioBuf.getChannelData(0);
             const step = Math.max(1, Math.ceil(channelData.length / 80));
             const p = [];
             for(let i=0; i<80; i++) {
                 let min = 1.0;
                 let max = -1.0;
                 for (let j=0; j<step; j++) {
                     const val = channelData[i*step + j];
                     if (val === undefined) break;
                     if (val < min) min = val;
                     if (val > max) max = val;
                 }
                 p.push(Math.max(8, Math.abs(max - min) * 100));
             }
             setPeaks(p);
         })
         .catch(() => {
             if(!isCancelled) setPeaks(PLACEHOLDER_PEAKS);
         });

       return () => { isCancelled = true; };
   }, [url]);

   return (
       <div className="w-full h-full object-cover px-1 flex items-center justify-between gap-[1px]" title={url ? undefined : 'No audio loaded'}>
          {peaks.map((p, i) => (
             <div key={i} className="flex-1 bg-black/60 dark:bg-white/80 rounded-full transition-all" style={{ height: `${p}%` }} />
          ))}
       </div>
   );
}