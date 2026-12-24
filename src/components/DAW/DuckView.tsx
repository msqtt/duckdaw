import React, { useEffect, useRef } from 'react';
import * as Tone from 'tone';
import { useDAWStore, type EffectInstanceData } from '../../store/dawStore';
import { engine } from '../../lib/audioEngine';
import { subscribeFrame } from '../../lib/ticker';
import { mergeAnalyserChannels } from '../../lib/audioAnalysis';
import {
  analyzeDuckAudio,
  chooseDuckAction,
  computeDuckPose,
  DUCK_ACTION_LABELS,
  DUCK_OUTFITS,
  normalizeDuckOutfit,
  type DuckAction,
  type DuckAudioFeatures,
  type DuckOutfit,
  type DuckPose,
} from '../../lib/duckVisual';

const LOGICAL_WIDTH = 300;
const LOGICAL_HEIGHT = 170;
const DUCK_YELLOW = '#facc15';
const DUCK_LIGHT = '#fde047';
const DUCK_SHADE = '#eab308';
const BEAK = '#fb923c';
const BEAK_DARK = '#ea580c';

interface DuckViewProps {
  trackId: string;
  trackName: string;
  accent: string;
  compact: boolean;
  effect: EffectInstanceData;
}

function prepareCanvas(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
  const cssWidth = canvas.clientWidth || canvas.parentElement?.clientWidth || 220;
  const cssHeight = canvas.clientHeight || canvas.parentElement?.clientHeight || 80;
  const width = Math.max(1, Math.round(cssWidth * dpr));
  const height = Math.max(1, Math.round(cssHeight * dpr));
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssWidth, cssHeight);
  return { ctx, width: cssWidth, height: cssHeight };
}

function sampleRateOf() {
  try {
    return Tone.getContext().sampleRate || 48000;
  } catch {
    return 48000;
  }
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function drawCloud(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.fillStyle = 'rgba(255,255,255,0.82)';
  ctx.beginPath();
  ctx.ellipse(0, 0, 16, 8, 0, 0, Math.PI * 2);
  ctx.ellipse(13, 2, 12, 7, 0, 0, Math.PI * 2);
  ctx.ellipse(-13, 2, 11, 6, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawBackground(ctx: CanvasRenderingContext2D, outfit: DuckOutfit, elapsed: number) {
  if (outfit === 'normal') {
    const sky = ctx.createLinearGradient(0, 0, 0, LOGICAL_HEIGHT);
    sky.addColorStop(0, '#dbeafe');
    sky.addColorStop(0.55, '#fef3c7');
    sky.addColorStop(1, '#fde68a');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);

    const sunGlow = ctx.createRadialGradient(244, 32, 4, 244, 32, 30);
    sunGlow.addColorStop(0, 'rgba(251,191,36,0.6)');
    sunGlow.addColorStop(1, 'rgba(251,191,36,0)');
    ctx.fillStyle = sunGlow;
    ctx.beginPath();
    ctx.arc(244, 32, 30, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.arc(244, 32, 13, 0, Math.PI * 2);
    ctx.fill();

    drawCloud(ctx, 54, 32, 1);
    drawCloud(ctx, 114, 48, 0.72);

    ctx.fillStyle = '#86efac';
    ctx.beginPath();
    ctx.ellipse(150, 178, 220, 54, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#4ade80';
    ctx.beginPath();
    ctx.ellipse(52, 180, 110, 34, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(125,211,252,0.55)';
    ctx.beginPath();
    ctx.ellipse(150, 154, 96, 14, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#16a34a';
    ctx.lineWidth = 1.4;
    ctx.lineCap = 'round';
    const tufts: [number, number][] = [[20, 144], [34, 150], [278, 146], [265, 151], [230, 152]];
    for (const [x, y] of tufts) {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - 2, y - 7);
      ctx.moveTo(x, y);
      ctx.lineTo(x + 3, y - 6);
      ctx.stroke();
    }
    return;
  }

  if (outfit === 'christmas') {
    const sky = ctx.createLinearGradient(0, 0, 0, LOGICAL_HEIGHT);
    sky.addColorStop(0, '#0b1b3a');
    sky.addColorStop(1, '#1e3a5f');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);

    const moonGlow = ctx.createRadialGradient(248, 30, 3, 248, 30, 24);
    moonGlow.addColorStop(0, 'rgba(248,250,252,0.5)');
    moonGlow.addColorStop(1, 'rgba(248,250,252,0)');
    ctx.fillStyle = moonGlow;
    ctx.beginPath();
    ctx.arc(248, 30, 24, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.arc(248, 30, 11, 0, Math.PI * 2);
    ctx.fill();

    for (let i = 0; i < 14; i += 1) {
      const x = (i * 71 + 23) % LOGICAL_WIDTH;
      const y = (i * 43 + 11) % 120;
      const alpha = 0.3 + 0.35 * Math.sin(elapsed * 1.7 + i);
      ctx.fillStyle = `rgba(226,232,240,${Math.max(0.08, alpha).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(x, y, 0.8, 0, Math.PI * 2);
      ctx.fill();
    }

    const ground = ctx.createLinearGradient(0, 132, 0, LOGICAL_HEIGHT);
    ground.addColorStop(0, '#e0f2fe');
    ground.addColorStop(1, '#bfdbfe');
    ctx.fillStyle = ground;
    ctx.beginPath();
    ctx.moveTo(0, 138);
    ctx.quadraticCurveTo(75, 126, 150, 136);
    ctx.quadraticCurveTo(225, 145, 300, 130);
    ctx.lineTo(300, LOGICAL_HEIGHT);
    ctx.lineTo(0, LOGICAL_HEIGHT);
    ctx.closePath();
    ctx.fill();

    for (let i = 0; i < 26; i += 1) {
      const speedX = 8 + (i % 5) * 4;
      const speedY = 16 + (i % 4) * 7;
      const x = ((i * 61 + elapsed * speedX) % 315) - 8;
      const y = ((i * 47 + elapsed * speedY) % 178) - 6;
      const radius = 0.9 + (i % 3) * 0.55;
      ctx.fillStyle = `rgba(248,250,252,${(0.35 + (i % 4) * 0.12).toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(x, y, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    return;
  }

  const sky = ctx.createLinearGradient(0, 0, 0, LOGICAL_HEIGHT);
  sky.addColorStop(0, '#050816');
  sky.addColorStop(1, '#1e1b4b');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, LOGICAL_WIDTH, LOGICAL_HEIGHT);

  for (let i = 0; i < 34; i += 1) {
    const x = (i * 73 + 17) % LOGICAL_WIDTH;
    const y = (i * 47 + 9) % 154;
    const twinkle = 0.35 + 0.45 * Math.sin(elapsed * 2.2 + i * 1.7);
    const radius = 0.7 + (i % 3) * 0.4;
    ctx.fillStyle = `rgba(248,250,252,${Math.max(0.1, twinkle).toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.save();
  ctx.translate(250, 31);
  ctx.rotate(-0.32);
  ctx.strokeStyle = 'rgba(191,219,254,0.72)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(0, 0, 20, 6, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#60a5fa';
  ctx.beginPath();
  ctx.arc(0, 0, 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(191,219,254,0.35)';
  ctx.beginPath();
  ctx.ellipse(-3, -4, 5, 3, -0.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.fillStyle = '#1e293b';
  ctx.beginPath();
  ctx.ellipse(150, 190, 220, 52, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#334155';
  const craters: [number, number, number, number][] = [[58, 156, 10, 4], [244, 154, 12, 4], [186, 164, 8, 3], [116, 165, 6, 2.5]];
  for (const [x, y, rx, ry] of craters) {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawFoot(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  side: number,
  astronaut: boolean,
  lift: number,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(side * (0.06 + lift * 0.16));
  ctx.beginPath();
  ctx.ellipse(0, 0, 10, 5.5, side * 0.06, 0, Math.PI * 2);
  ctx.fillStyle = astronaut ? '#e2e8f0' : BEAK;
  ctx.fill();
  ctx.strokeStyle = astronaut ? '#64748b' : BEAK_DARK;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.strokeStyle = astronaut ? 'rgba(100,116,139,0.7)' : 'rgba(154,52,18,0.45)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  if (astronaut) {
    ctx.moveTo(-6, 2.5);
    ctx.lineTo(6, 2.5);
  } else {
    ctx.moveTo(-3, 0);
    ctx.lineTo(-3, 4);
    ctx.moveTo(2, 0);
    ctx.lineTo(2, 4);
  }
  ctx.stroke();
  ctx.restore();
}

function drawDuck(ctx: CanvasRenderingContext2D, outfit: DuckOutfit, pose: DuckPose) {
  const astronaut = outfit === 'astronaut';
  const bodyLight = astronaut ? '#ffffff' : DUCK_LIGHT;
  const bodyMain = astronaut ? '#e2e8f0' : DUCK_YELLOW;
  const bodyShade = astronaut ? '#94a3b8' : DUCK_SHADE;

  if (astronaut) {
    roundRectPath(ctx, -50, -10, 28, 48, 9);
    const pack = ctx.createLinearGradient(-50, -10, -22, 38);
    pack.addColorStop(0, '#e2e8f0');
    pack.addColorStop(1, '#94a3b8');
    ctx.fillStyle = pack;
    ctx.fill();
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    roundRectPath(ctx, -45, 4, 16, 14, 3);
    ctx.fillStyle = '#475569';
    ctx.fill();
    const lights: [number, string][] = [[-41, '#fb923c'], [-35.5, '#38bdf8'], [-30, '#34d399']];
    for (const [lightX, color] of lights) {
      ctx.beginPath();
      ctx.arc(lightX, 9, 1.8, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-43, 20);
    ctx.lineTo(-31, 20);
    ctx.moveTo(-43, 25);
    ctx.lineTo(-35, 25);
    ctx.stroke();
  }

  ctx.beginPath();
  ctx.moveTo(-31, 4);
  ctx.quadraticCurveTo(-48, -3, -50, 8);
  ctx.quadraticCurveTo(-43, 13, -32, 14);
  ctx.closePath();
  ctx.fillStyle = astronaut ? '#e2e8f0' : DUCK_YELLOW;
  ctx.fill();
  ctx.strokeStyle = bodyShade;
  ctx.lineWidth = 1.2;
  ctx.stroke();

  drawFoot(ctx, -15, 50 - pose.footLiftLeft * 10, -1, astronaut, pose.footLiftLeft);
  drawFoot(ctx, 15, 50 - pose.footLiftRight * 10, 1, astronaut, pose.footLiftRight);

  ctx.save();
  const bodyGrad = ctx.createLinearGradient(0, -18, 0, 42);
  bodyGrad.addColorStop(0, bodyLight);
  bodyGrad.addColorStop(1, bodyMain);
  ctx.beginPath();
  ctx.ellipse(0, 10, 37, 29, 0, 0, Math.PI * 2);
  ctx.fillStyle = bodyGrad;
  ctx.fill();
  ctx.strokeStyle = bodyShade;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  if (astronaut) {
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(0, 10, 37, 29, 0, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = 'rgba(56,189,248,0.8)';
    ctx.fillRect(-40, 23, 80, 7);
    ctx.fillStyle = 'rgba(148,163,184,0.35)';
    ctx.fillRect(-40, 30, 80, 10);
    ctx.restore();

    roundRectPath(ctx, -4, 4, 24, 15, 4);
    ctx.fillStyle = '#1e293b';
    ctx.fill();
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 1;
    ctx.stroke();
    const panelLights: [number, string][] = [[2, '#fb923c'], [8, '#38bdf8'], [14, '#34d399']];
    for (const [lightX, color] of panelLights) {
      ctx.beginPath();
      ctx.arc(lightX, 9, 1.8, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    }
    ctx.strokeStyle = '#94a3b8';
    ctx.beginPath();
    ctx.moveTo(1, 14.5);
    ctx.lineTo(15, 14.5);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(-20, 8, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = '#ef4444';
    ctx.fill();
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 1;
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.ellipse(-4, 18, 21, 15, -0.1, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.26)';
    ctx.fill();
  }
  ctx.restore();

  ctx.save();
  ctx.translate(-12, 6);
  ctx.rotate(pose.wingAngle);
  ctx.beginPath();
  ctx.ellipse(0, 8, 18, 10.5, -0.12, 0, Math.PI * 2);
  const wingGrad = ctx.createLinearGradient(0, -2, 0, 18);
  wingGrad.addColorStop(0, astronaut ? '#ffffff' : DUCK_LIGHT);
  wingGrad.addColorStop(1, astronaut ? '#cbd5e1' : DUCK_YELLOW);
  ctx.fillStyle = wingGrad;
  ctx.fill();
  ctx.strokeStyle = bodyShade;
  ctx.lineWidth = 1.3;
  ctx.stroke();
  ctx.strokeStyle = astronaut ? 'rgba(100,116,139,0.5)' : 'rgba(202,138,4,0.4)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-9, 6);
  ctx.quadraticCurveTo(1, 11, 10, 9);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-6, 11);
  ctx.quadraticCurveTo(2, 14, 7, 13);
  ctx.stroke();
  ctx.restore();

  if (outfit === 'christmas') {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(6, -2);
    ctx.quadraticCurveTo(13, 10, 9, 24);
    ctx.lineTo(-2, 23);
    ctx.quadraticCurveTo(0, 10, -4, -2);
    ctx.closePath();
    ctx.fillStyle = '#dc2626';
    ctx.fill();
    ctx.strokeStyle = '#991b1b';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.7)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(2, 17);
    ctx.lineTo(8, 17.5);
    ctx.stroke();

    ctx.save();
    ctx.translate(8, -6);
    ctx.rotate(-0.12);
    roundRectPath(ctx, -24, -5, 44, 10, 5);
    const scarf = ctx.createLinearGradient(0, -5, 0, 5);
    scarf.addColorStop(0, '#ef4444');
    scarf.addColorStop(1, '#b91c1c');
    ctx.fillStyle = scarf;
    ctx.fill();
    ctx.strokeStyle = '#991b1b';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();
    ctx.restore();
  }

  ctx.save();
  ctx.translate(20, -24);
  ctx.rotate(pose.headTilt);
  const headGrad = ctx.createLinearGradient(0, -24, 0, 24);
  headGrad.addColorStop(0, DUCK_LIGHT);
  headGrad.addColorStop(1, DUCK_YELLOW);
  ctx.beginPath();
  ctx.arc(0, 0, 24, 0, Math.PI * 2);
  ctx.fillStyle = headGrad;
  ctx.fill();
  ctx.strokeStyle = DUCK_SHADE;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.beginPath();
  ctx.ellipse(-3, 5, 5, 3, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(251,113,133,0.32)';
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(17, -4);
  ctx.quadraticCurveTo(37, -8, 44, 0);
  ctx.quadraticCurveTo(37, 7, 17, 3);
  ctx.closePath();
  ctx.fillStyle = BEAK;
  ctx.fill();
  ctx.strokeStyle = BEAK_DARK;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(20, 1);
  ctx.quadraticCurveTo(30, 3, 38, -1);
  ctx.strokeStyle = 'rgba(154,52,18,0.65)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(25, -3, 0.8, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(154,52,18,0.5)';
  ctx.fill();

  if (pose.blink) {
    ctx.strokeStyle = '#1f2937';
    ctx.lineWidth = 1.8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(3, -7);
    ctx.quadraticCurveTo(7, -4, 11, -7);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(7, -7, 4.2, 0, Math.PI * 2);
    ctx.fillStyle = '#1f2937';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(8.3, -8.3, 1.5, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  }

  if (outfit === 'normal') {
    ctx.fillStyle = DUCK_LIGHT;
    ctx.strokeStyle = DUCK_SHADE;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(-12, -21);
    ctx.quadraticCurveTo(-15, -31, -7, -29);
    ctx.quadraticCurveTo(-6, -34, 0, -29);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (outfit === 'christmas') {
    ctx.beginPath();
    ctx.moveTo(-20, -21);
    ctx.quadraticCurveTo(-13, -38, 10, -45);
    ctx.quadraticCurveTo(14, -35, 20, -20);
    ctx.closePath();
    ctx.fillStyle = '#dc2626';
    ctx.fill();
    ctx.strokeStyle = '#991b1b';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-8, -28);
    ctx.quadraticCurveTo(0, -32, 7, -33);
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 1;
    ctx.stroke();
    roundRectPath(ctx, -24, -25, 48, 10, 5);
    ctx.fillStyle = '#f8fafc';
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(12, -45, 6, 0, Math.PI * 2);
    ctx.fillStyle = '#f8fafc';
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.ellipse(0, 23, 25, 7, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#cbd5e1';
    ctx.fill();
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(12, -22);
    ctx.lineTo(21, -35);
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(21, -35, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = '#fb923c';
    ctx.fill();
    ctx.strokeStyle = '#ea580c';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, 31, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(186,230,253,0.16)';
    ctx.fill();
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 27, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, 23, Math.PI * 1.05, Math.PI * 1.45);
    ctx.strokeStyle = 'rgba(255,255,255,0.7)';
    ctx.lineWidth = 3.5;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(-7, -13, 1.7, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fill();
  }
  ctx.restore();
}

function drawSparkle(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, alpha: number, color: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.globalAlpha = Math.min(1, Math.max(0, alpha));
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let index = 0; index < 8; index += 1) {
    const angle = (index * Math.PI) / 4;
    const radius = index % 2 === 0 ? size : size * 0.36;
    const px = Math.cos(angle) * radius;
    const py = Math.sin(angle) * radius;
    if (index === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawNote(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number, alpha: number, color: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.globalAlpha = Math.min(1, Math.max(0, alpha));
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.ellipse(0, 0, 4.2, 3, -0.25, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(3.5, -1);
  ctx.lineTo(3.5, -14);
  ctx.quadraticCurveTo(9, -12, 10, -6);
  ctx.stroke();
  ctx.restore();
}

function drawActionFx(
  ctx: CanvasRenderingContext2D,
  action: DuckAction,
  pose: DuckPose,
  beat: number,
  playing: boolean,
  accent: string,
) {
  if (!playing) return;
  const phase = beat - Math.floor(beat);
  const alpha = pose.pulse;
  if (action === 'flap') {
    drawSparkle(ctx, 86, 72 - phase * 6, 5, 0.3 + alpha * 0.65, accent);
    drawSparkle(ctx, 214, 86 - phase * 8, 4, 0.25 + alpha * 0.6, '#fde047');
    drawSparkle(ctx, 106, 48 + phase * 4, 3, 0.2 + alpha * 0.5, '#f8fafc');
  } else if (action === 'sway') {
    drawNote(ctx, 84 + Math.sin(beat * Math.PI) * 4, 80 - phase * 8, 1, 0.35 + alpha * 0.5, accent);
    drawNote(ctx, 218 - Math.sin(beat * Math.PI) * 4, 64 - phase * 6, 0.85, 0.3 + alpha * 0.45, '#38bdf8');
  } else if (action === 'stomp') {
    ctx.save();
    ctx.strokeStyle = accent;
    ctx.globalAlpha = 0.18 + alpha * 0.62;
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    const sideX = pose.footLiftLeft > 0.1 ? 134 : 166;
    ctx.beginPath();
    ctx.arc(sideX, 146, 10 + (1 - alpha) * 4, Math.PI * 1.1, Math.PI * 1.9);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(sideX, 146, 15 + (1 - alpha) * 5, Math.PI * 1.2, Math.PI * 1.8);
    ctx.stroke();
    ctx.restore();
  } else if (action === 'bounce' && alpha > 0.15) {
    drawSparkle(ctx, 220, 70 - phase * 6, 3.5, alpha * 0.7, accent);
  }
}

function drawHud(
  ctx: CanvasRenderingContext2D,
  features: DuckAudioFeatures,
  beat: number,
  playing: boolean,
  beatsPerBar: number,
  accent: string,
) {
  const beatCount = Math.max(1, Math.min(12, Math.round(beatsPerBar)));
  const currentBeat = playing
    ? ((Math.floor(beat) % beatCount) + beatCount) % beatCount
    : -1;
  const beatPanelWidth = 14 + beatCount * 11;
  roundRectPath(ctx, 10, 10, beatPanelWidth, 22, 11);
  ctx.fillStyle = 'rgba(15,23,42,0.52)';
  ctx.fill();
  for (let index = 0; index < beatCount; index += 1) {
    const active = index === currentBeat;
    const x = 21 + index * 11;
    ctx.beginPath();
    ctx.arc(x, 21, index === 0 ? 3.4 : 3, 0, Math.PI * 2);
    ctx.fillStyle = active ? accent : index === 0 ? 'rgba(255,255,255,0.55)' : 'rgba(255,255,255,0.3)';
    ctx.fill();
    if (active) {
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  roundRectPath(ctx, 238, 10, 52, 42, 8);
  ctx.fillStyle = 'rgba(15,23,42,0.52)';
  ctx.fill();
  const bands = [
    { label: 'L', value: features.low, color: '#fb923c', dominant: features.dominant === 'low' },
    { label: 'M', value: features.mid, color: '#facc15', dominant: features.dominant === 'mid' },
    { label: 'H', value: features.high, color: '#38bdf8', dominant: features.dominant === 'high' },
  ];
  const trackY = 17;
  const trackHeight = 19;
  const barWidth = 8;
  ctx.font = '7px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  bands.forEach((band, index) => {
    const x = 247 + index * 13;
    roundRectPath(ctx, x, trackY, barWidth, trackHeight, 4);
    ctx.fillStyle = 'rgba(148,163,184,0.22)';
    ctx.fill();
    const fillHeight = 2 + Math.min(1, Math.max(0, band.value)) * (trackHeight - 2);
    ctx.save();
    ctx.globalAlpha = band.dominant ? 1 : 0.55;
    roundRectPath(ctx, x, trackY + trackHeight - fillHeight, barWidth, fillHeight, 4);
    ctx.fillStyle = band.color;
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = band.dominant ? '#f8fafc' : 'rgba(226,232,240,0.55)';
    ctx.fillText(band.label, x + barWidth / 2, 43);
  });
}

function drawDuckScene(
  ctx: CanvasRenderingContext2D,
  outfit: DuckOutfit,
  action: DuckAction,
  pose: DuckPose,
  features: DuckAudioFeatures,
  beat: number,
  playing: boolean,
  elapsed: number,
  beatsPerBar: number,
  accent: string,
) {
  drawBackground(ctx, outfit, elapsed);

  if (playing) {
    ctx.save();
    ctx.globalAlpha = 0.08 + pose.pulse * 0.22;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.ellipse(
      150 + pose.sway,
      92 + pose.bounce,
      72 + pose.pulse * 8,
      58 + pose.pulse * 6,
      0,
      0,
      Math.PI * 2,
    );
    ctx.stroke();
    ctx.restore();
  }

  const shadowScale = Math.min(1.1, Math.max(0.65, 1 + Math.min(0, pose.bounce) * 0.012));
  ctx.fillStyle = outfit === 'normal' ? 'rgba(21,128,61,0.28)' : 'rgba(2,6,23,0.38)';
  ctx.beginPath();
  ctx.ellipse(150 + pose.sway, 149, 43 * shadowScale, 8 * shadowScale, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.translate(150 + pose.sway, 92 + pose.bounce);
  ctx.rotate(pose.tilt);
  ctx.scale(pose.scaleX, pose.scaleY);
  drawDuck(ctx, outfit, pose);
  ctx.restore();

  drawActionFx(ctx, action, pose, beat, playing, accent);
  drawHud(ctx, features, beat, playing, beatsPerBar, accent);
}

export function DuckView({ trackId, trackName, accent, compact, effect }: DuckViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const actionRef = useRef<HTMLSpanElement>(null);
  const bpmRef = useRef<HTMLSpanElement>(null);
  const updateEffect = useDAWStore(state => state.updateEffect);
  const beatsPerBar = useDAWStore(state => Math.max(1, Math.min(12, Math.round(state.timeSignature[0] || 4))));
  const outfit = normalizeDuckOutfit(effect.params?.outfit);
  const outfitRef = useRef<DuckOutfit>(outfit);
  outfitRef.current = outfit;
  const outfitLabel = DUCK_OUTFITS.find(option => option.id === outfit)?.label ?? 'Normal';

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const sampleRate = sampleRateOf();
    let lastBeatIndex = -1;
    let wasPlaying = false;
    let currentAction: DuckAction = 'idle';

    const draw = () => {
      const now = performance.now();
      const fftRaw = engine.getTrackAnalyser(trackId, 'fft')?.getValue();
      const fft = fftRaw ? mergeAnalyserChannels(fftRaw, 'db') : null;
      const waveRaw = engine.getTrackAnalyser(trackId, 'waveform')?.getValue();
      const wave = waveRaw ? mergeAnalyserChannels(waveRaw, 'linear') : null;
      const features = analyzeDuckAudio(fft, wave, sampleRate);
      const rawBpm = Number(Tone.Transport.bpm?.value);
      const bpm = Number.isFinite(rawBpm) && rawBpm > 0 ? rawBpm : 120;
      const ppq = Tone.Transport.PPQ || 192;
      const beat = Tone.Transport.ticks / ppq;
      const playing = Tone.Transport.state === 'started';
      const beatIndex = Math.floor(beat);

      if (!playing) {
        currentAction = 'idle';
        lastBeatIndex = -1;
      } else if (!wasPlaying || beatIndex !== lastBeatIndex) {
        lastBeatIndex = beatIndex;
        currentAction = chooseDuckAction(features, true);
      }
      wasPlaying = playing;

      const pose = computeDuckPose(beat, currentAction, features.intensity, now / 1000, playing);
      const actionLabel = DUCK_ACTION_LABELS[currentAction];
      if (actionRef.current && actionRef.current.textContent !== actionLabel) {
        actionRef.current.textContent = actionLabel;
      }
      const bpmLabel = String(Math.round(bpm));
      if (bpmRef.current && bpmRef.current.textContent !== bpmLabel) {
        bpmRef.current.textContent = bpmLabel;
      }

      const surface = prepareCanvas(canvas);
      if (!surface) return;
      const { ctx, width, height } = surface;
      ctx.save();
      ctx.scale(width / LOGICAL_WIDTH, height / LOGICAL_HEIGHT);
      drawDuckScene(
        ctx,
        outfitRef.current,
        currentAction,
        pose,
        features,
        beat,
        playing,
        now / 1000,
        beatsPerBar,
        accent,
      );
      ctx.restore();
    };

    draw();
    return subscribeFrame(draw);
  }, [accent, beatsPerBar, trackId]);

  const setOutfit = (next: DuckOutfit) => {
    if (next === outfit) return;
    updateEffect({ kind: 'track', id: trackId }, effect.id, {
      params: { ...effect.params, outfit: next },
    });
  };

  return (
    <div className="flex flex-col gap-1.5 min-w-0" data-duck-view data-duck-outfit={outfit}>
      <div className={`relative w-full overflow-hidden rounded-lg bg-neutral-950 border border-neutral-800 ${compact ? 'h-20' : 'aspect-video'}`}>
        <canvas
          ref={canvasRef}
          className="w-full h-full block"
          role="img"
          aria-label={`Animated dancing duck for ${trackName} wearing the ${outfitLabel} outfit`}
        />
      </div>
      <div className="flex items-center justify-between gap-1 px-0.5 text-[9px] font-mono tabular-nums text-neutral-400">
        <span className="flex items-center gap-1 min-w-0">
          <span className="uppercase tracking-wide text-neutral-500">Duck</span>
          <span ref={actionRef} data-duck-action className="text-neutral-600 dark:text-neutral-200 truncate">
            Chilling
          </span>
        </span>
        <span className="flex items-center gap-1 shrink-0">
          <span className="uppercase tracking-wide text-neutral-500">BPM</span>
          <span ref={bpmRef} data-duck-bpm className="text-neutral-600 dark:text-neutral-200">
            120
          </span>
        </span>
      </div>
      <div className="flex gap-1" role="group" aria-label="Duck outfit">
        {DUCK_OUTFITS.map(option => {
          const active = option.id === outfit;
          return (
            <button
              key={option.id}
              type="button"
              data-duck-outfit-option={option.id}
              aria-pressed={active}
              title={`${option.label} outfit`}
              onClick={() => setOutfit(option.id)}
              className={`flex-1 flex items-center justify-center gap-1 rounded border px-1 py-0.5 text-[9px] font-medium transition-colors ${
                active
                  ? 'border-transparent'
                  : 'border-neutral-300 dark:border-neutral-700 text-neutral-500 hover:border-neutral-400 dark:hover:border-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-200'
              }`}
              style={active
                ? { backgroundColor: option.accent, color: option.id === 'normal' ? '#1f2937' : '#ffffff' }
                : undefined}
            >
              <span
                className="w-1.5 h-1.5 rounded-full shrink-0"
                style={{ backgroundColor: active ? 'rgba(255,255,255,0.72)' : option.accent }}
              />
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
