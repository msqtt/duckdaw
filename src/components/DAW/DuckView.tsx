import React, { useEffect, useRef } from 'react';
import * as Tone from 'tone';
import { useDAWStore, type EffectInstanceData, type EffectTarget } from '../../store/dawStore';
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

interface DuckViewProps {
  target: EffectTarget;
  targetName: string;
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

function softEllipse(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  inner: string,
  outer: string,
) {
  if (rx <= 0 || ry <= 0) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, ry / rx);
  const gradient = ctx.createRadialGradient(0, 0, rx * 0.08, 0, 0, rx);
  gradient.addColorStop(0, inner);
  gradient.addColorStop(1, outer);
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(0, 0, rx, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function duckBodyPath(ctx: CanvasRenderingContext2D) {
  ctx.beginPath();
  ctx.moveTo(-30, -18);
  ctx.bezierCurveTo(-19, -27, 8, -28, 26, -19);
  ctx.bezierCurveTo(41, -10, 45, 12, 30, 27);
  ctx.bezierCurveTo(15, 41, -13, 42, -29, 29);
  ctx.bezierCurveTo(-42, 18, -43, -6, -30, -18);
  ctx.closePath();
}

function webFootPath(ctx: CanvasRenderingContext2D) {
  ctx.beginPath();
  ctx.moveTo(4, -4);
  ctx.bezierCurveTo(-1, -6, -9, -4.2, -15, -0.2);
  ctx.bezierCurveTo(-18, 1.8, -18, 5, -14.2, 5.8);
  ctx.bezierCurveTo(-11, 6.4, -8.4, 4.8, -6.2, 4.6);
  ctx.bezierCurveTo(-4.8, 6.8, 0.6, 7.2, 2.7, 5);
  ctx.bezierCurveTo(4.8, 6.8, 8.8, 5.8, 8.4, 2.6);
  ctx.bezierCurveTo(8.1, -0.4, 6.5, -2.8, 4, -4);
  ctx.closePath();
}

function bootPath(ctx: CanvasRenderingContext2D) {
  ctx.beginPath();
  ctx.moveTo(6, -6.5);
  ctx.bezierCurveTo(1, -8.2, -8, -6.4, -14, -2.2);
  ctx.bezierCurveTo(-18, 0, -18, 4.2, -14, 5.6);
  ctx.lineTo(6.2, 5.6);
  ctx.bezierCurveTo(10.2, 5.6, 11.2, 2.4, 10, -0.2);
  ctx.bezierCurveTo(9, -3.2, 8, -5.2, 6, -6.5);
  ctx.closePath();
}

function drawFoot(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rotation: number,
  astronaut: boolean,
  far: boolean,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  if (far) ctx.scale(0.94, 0.94);

  if (astronaut) {
    bootPath(ctx);
    const bootGrad = ctx.createLinearGradient(-10, -7, 4, 7);
    if (far) {
      bootGrad.addColorStop(0, '#cbd5e1');
      bootGrad.addColorStop(0.55, '#94a3b8');
      bootGrad.addColorStop(1, '#64748b');
    } else {
      bootGrad.addColorStop(0, '#ffffff');
      bootGrad.addColorStop(0.5, '#e2e8f0');
      bootGrad.addColorStop(1, '#94a3b8');
    }
    ctx.fillStyle = bootGrad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(71,85,105,0.55)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-13.5, 3.6);
    ctx.lineTo(7.2, 3.8);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(56,189,248,0.85)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-11.5, -1.2);
    ctx.quadraticCurveTo(-4, -3.2, 4, -2.6);
    ctx.stroke();

    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.beginPath();
    ctx.ellipse(-5.5, -4.2, 5.2, 1.6, -0.15, 0, Math.PI * 2);
    ctx.fill();
  } else {
    webFootPath(ctx);
    const footGrad = ctx.createLinearGradient(-8, -6, 2, 7);
    if (far) {
      footGrad.addColorStop(0, '#fb923c');
      footGrad.addColorStop(0.55, '#ea580c');
      footGrad.addColorStop(1, '#b45309');
    } else {
      footGrad.addColorStop(0, '#fdba74');
      footGrad.addColorStop(0.5, '#fb923c');
      footGrad.addColorStop(1, '#ea580c');
    }
    ctx.fillStyle = footGrad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(154,52,18,0.42)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.strokeStyle = 'rgba(154,52,18,0.4)';
    ctx.lineWidth = 0.9;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-10, 1.6);
    ctx.quadraticCurveTo(-8.2, 3.2, -6.4, 4.2);
    ctx.moveTo(-0.2, 2);
    ctx.quadraticCurveTo(0.9, 3.4, 2.2, 4.7);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255,255,255,0.38)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(-11.5, -1.2);
    ctx.quadraticCurveTo(-6, -3.6, 0.5, -2.4);
    ctx.stroke();
  }
  ctx.restore();
}

function drawLeg(
  ctx: CanvasRenderingContext2D,
  hipX: number,
  hipY: number,
  footX: number,
  ankleY: number,
  lift: number,
  far: boolean,
  astronaut: boolean,
) {
  const kneeX = (hipX + footX) / 2 + lift * 6 + (far ? 1 : 0);
  const kneeY = (hipY + ankleY) / 2 - lift * 1.6;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = astronaut
    ? (far ? '#94a3b8' : '#cbd5e1')
    : (far ? '#d97706' : '#f59e0b');
  ctx.lineWidth = far ? 4 : 4.7;
  ctx.beginPath();
  ctx.moveTo(hipX, hipY);
  ctx.quadraticCurveTo(kneeX, kneeY, footX, ankleY);
  ctx.stroke();

  ctx.strokeStyle = astronaut ? 'rgba(255,255,255,0.55)' : 'rgba(255,237,180,0.55)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(hipX - 0.8, hipY + 1);
  ctx.quadraticCurveTo(kneeX - 0.8, kneeY, footX - 0.8, ankleY - 1);
  ctx.stroke();
  ctx.restore();
}

function drawWing(ctx: CanvasRenderingContext2D, outfit: DuckOutfit, pose: DuckPose) {
  const astronaut = outfit === 'astronaut';
  softEllipse(ctx, 13, 12, 28, 20, 'rgba(92,50,0,0.26)', 'rgba(92,50,0,0)');
  ctx.save();
  ctx.translate(-2, -2);
  ctx.rotate(pose.wingAngle);

  const wingPath = () => {
    ctx.beginPath();
    ctx.moveTo(-2, -4);
    ctx.bezierCurveTo(10, -12, 27, -5, 38, 10);
    ctx.bezierCurveTo(33, 20, 16, 24, -2, 15);
    ctx.bezierCurveTo(-8, 10, -8, 0, -2, -4);
    ctx.closePath();
  };
  wingPath();
  const wingGrad = ctx.createLinearGradient(-4, -10, 28, 23);
  if (astronaut) {
    wingGrad.addColorStop(0, '#ffffff');
    wingGrad.addColorStop(0.55, '#e2e8f0');
    wingGrad.addColorStop(1, '#94a3b8');
  } else {
    wingGrad.addColorStop(0, '#fff6b8');
    wingGrad.addColorStop(0.38, '#fde047');
    wingGrad.addColorStop(0.8, '#f5c211');
    wingGrad.addColorStop(1, '#d99a05');
  }
  ctx.fillStyle = wingGrad;
  ctx.fill();
  ctx.strokeStyle = astronaut ? 'rgba(71,85,105,0.45)' : 'rgba(161,98,7,0.4)';
  ctx.lineWidth = 1.25;
  ctx.stroke();

  ctx.save();
  wingPath();
  ctx.clip();
  softEllipse(ctx, 10, 2, 20, 12, 'rgba(255,255,255,0.4)', 'rgba(255,255,255,0)');
  softEllipse(ctx, 18, 21, 26, 14, 'rgba(146,64,14,0.18)', 'rgba(146,64,14,0)');
  ctx.restore();

  ctx.strokeStyle = astronaut ? 'rgba(100,116,139,0.45)' : 'rgba(180,110,0,0.36)';
  ctx.lineWidth = 1.1;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(6, 3);
  ctx.quadraticCurveTo(21, 5, 33, 12);
  ctx.moveTo(1, 9);
  ctx.quadraticCurveTo(15, 13, 28, 17);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(2, -3);
  ctx.quadraticCurveTo(14, -8, 27, 1);
  ctx.stroke();
  ctx.restore();
}

function drawScarf(ctx: CanvasRenderingContext2D) {
  ctx.save();
  ctx.translate(-2, -6);
  ctx.rotate(-0.15);
  roundRectPath(ctx, -24, -5, 46, 11, 5.5);
  const band = ctx.createLinearGradient(0, -6, 0, 6);
  band.addColorStop(0, '#ef4444');
  band.addColorStop(0.55, '#dc2626');
  band.addColorStop(1, '#991b1b');
  ctx.fillStyle = band;
  ctx.fill();
  ctx.strokeStyle = 'rgba(127,29,29,0.55)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = 'rgba(255,255,255,0.86)';
  for (const x of [-16, -6, 4, 14]) {
    ctx.beginPath();
    ctx.arc(x, 0, 1.15, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.save();
  ctx.translate(13, 3);
  ctx.rotate(0.28);
  roundRectPath(ctx, -6, 0, 12, 23, 4);
  const tail = ctx.createLinearGradient(0, 0, 0, 23);
  tail.addColorStop(0, '#dc2626');
  tail.addColorStop(1, '#991b1b');
  ctx.fillStyle = tail;
  ctx.fill();
  ctx.strokeStyle = 'rgba(127,29,29,0.55)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.75)';
  ctx.lineWidth = 1;
  for (const x of [-3.5, 0, 3.5]) {
    ctx.beginPath();
    ctx.moveTo(x, 22);
    ctx.lineTo(x, 26);
    ctx.stroke();
  }
  ctx.restore();
  ctx.restore();
}

function drawSantaHat(ctx: CanvasRenderingContext2D) {
  ctx.save();
  ctx.translate(0, -19);
  ctx.rotate(-0.14);
  ctx.beginPath();
  ctx.moveTo(-16, 1);
  ctx.quadraticCurveTo(-6, -10, 4, -18);
  ctx.quadraticCurveTo(10, -23, 17, -21);
  ctx.quadraticCurveTo(11, -11, 13, 2);
  ctx.closePath();
  const hatGrad = ctx.createLinearGradient(-12, -22, 10, 4);
  hatGrad.addColorStop(0, '#f87171');
  hatGrad.addColorStop(0.5, '#ef4444');
  hatGrad.addColorStop(1, '#b91c1c');
  ctx.fillStyle = hatGrad;
  ctx.fill();
  ctx.strokeStyle = '#991b1b';
  ctx.lineWidth = 1.1;
  ctx.stroke();

  ctx.strokeStyle = 'rgba(127,29,29,0.35)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-8, -4);
  ctx.quadraticCurveTo(2, -8, 11, -6);
  ctx.stroke();

  roundRectPath(ctx, -20, -3.5, 40, 11, 5.5);
  const trim = ctx.createLinearGradient(0, -4, 0, 8);
  trim.addColorStop(0, '#ffffff');
  trim.addColorStop(1, '#dbe3ed');
  ctx.fillStyle = trim;
  ctx.fill();
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.stroke();

  const pom = ctx.createRadialGradient(16, -23, 1, 18, -21, 7);
  pom.addColorStop(0, '#ffffff');
  pom.addColorStop(1, '#dbe3ed');
  ctx.beginPath();
  ctx.arc(18, -21, 5.6, 0, Math.PI * 2);
  ctx.fillStyle = pom;
  ctx.fill();
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();
}

function drawHelmet(ctx: CanvasRenderingContext2D) {
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(-10, -2, 38, 31, 0, 0, Math.PI * 2);
  const glass = ctx.createRadialGradient(-24, -15, 3, -10, -2, 40);
  glass.addColorStop(0, 'rgba(224,242,254,0.34)');
  glass.addColorStop(0.55, 'rgba(147,197,253,0.14)');
  glass.addColorStop(1, 'rgba(59,130,246,0.08)');
  ctx.fillStyle = glass;
  ctx.fill();
  ctx.strokeStyle = 'rgba(226,232,240,0.9)';
  ctx.lineWidth = 2.2;
  ctx.stroke();

  ctx.strokeStyle = 'rgba(96,165,250,0.4)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.ellipse(-10, -2, 35, 28, 0, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255,255,255,0.72)';
  ctx.lineWidth = 3.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.ellipse(-10, -2, 30, 24, 0, Math.PI * 1.05, Math.PI * 1.42);
  ctx.stroke();

  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.beginPath();
  ctx.arc(-32, -21, 2.2, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.ellipse(-10, 28, 24, 6.5, 0, 0, Math.PI * 2);
  const ring = ctx.createLinearGradient(-34, 22, 14, 34);
  ring.addColorStop(0, '#f8fafc');
  ring.addColorStop(0.55, '#cbd5e1');
  ring.addColorStop(1, '#64748b');
  ctx.fillStyle = ring;
  ctx.fill();
  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.fillStyle = '#38bdf8';
  ctx.beginPath();
  ctx.arc(-10, 28, 2.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawHead(
  ctx: CanvasRenderingContext2D,
  outfit: DuckOutfit,
  pose: DuckPose,
  playing: boolean,
) {
  const astronaut = outfit === 'astronaut';
  ctx.save();
  const headBob = Math.sin(pose.walkPhase * 2 + 0.8) * (playing ? 1.1 : 0.45);
  ctx.translate(-22, -26 + headBob);
  ctx.rotate(pose.headTilt + Math.sin(pose.walkPhase) * 0.035);

  const headGrad = ctx.createRadialGradient(-8, -11, 3, 0, 1, 27);
  headGrad.addColorStop(0, '#fffbe0');
  headGrad.addColorStop(0.35, '#fef08a');
  headGrad.addColorStop(0.72, '#facc15');
  headGrad.addColorStop(1, '#e7a100');
  ctx.beginPath();
  ctx.ellipse(0, 0, 23, 22, 0, 0, Math.PI * 2);
  ctx.fillStyle = headGrad;
  ctx.fill();
  ctx.strokeStyle = 'rgba(146,84,0,0.3)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.save();
  ctx.beginPath();
  ctx.ellipse(0, 0, 22.4, 21.4, 0, 0, Math.PI * 2);
  ctx.clip();
  softEllipse(ctx, -13, 5.5, 10, 6.2, 'rgba(251,113,133,0.33)', 'rgba(251,113,133,0)');
  softEllipse(ctx, 4, 17, 27, 14, 'rgba(180,83,9,0.17)', 'rgba(180,83,9,0)');
  softEllipse(ctx, -11, -13, 18, 12, 'rgba(255,255,255,0.36)', 'rgba(255,255,255,0)');
  ctx.restore();

  if (outfit === 'normal') {
    ctx.beginPath();
    ctx.moveTo(2, -20);
    ctx.bezierCurveTo(1, -28, 6, -34, 11, -35);
    ctx.bezierCurveTo(10, -29, 9, -25, 9, -21);
    ctx.bezierCurveTo(13, -26, 17, -29, 21, -29);
    ctx.bezierCurveTo(19, -22, 15, -18, 9, -16);
    ctx.closePath();
    const tuft = ctx.createLinearGradient(4, -34, 12, -17);
    tuft.addColorStop(0, '#fffbe0');
    tuft.addColorStop(1, '#facc15');
    ctx.fillStyle = tuft;
    ctx.fill();
    ctx.strokeStyle = 'rgba(146,84,0,0.3)';
    ctx.lineWidth = 1.1;
    ctx.stroke();
  }

  const eyeX = -8.5;
  const eyeY = -6;
  if (pose.blink) {
    ctx.strokeStyle = '#3b2a12';
    ctx.lineWidth = 2.1;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(eyeX - 4.2, eyeY);
    ctx.quadraticCurveTo(eyeX, eyeY + 3, eyeX + 4.2, eyeY);
    ctx.stroke();
  } else {
    const eyeGrad = ctx.createRadialGradient(eyeX - 1.6, eyeY - 1.8, 0.4, eyeX, eyeY, 6);
    eyeGrad.addColorStop(0, '#544136');
    eyeGrad.addColorStop(0.5, '#231920');
    eyeGrad.addColorStop(1, '#0b0b10');
    ctx.beginPath();
    ctx.arc(eyeX, eyeY, 5.3, 0, Math.PI * 2);
    ctx.fillStyle = eyeGrad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.lineWidth = 0.8;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(eyeX - 1.8, eyeY - 2.1, 1.85, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(eyeX + 1.9, eyeY + 1.8, 0.8, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    ctx.fill();
  }

  const billOpen = playing ? Math.min(2.2, pose.pulse * 2.2) : 0;
  if (billOpen > 0.1) {
    ctx.beginPath();
    ctx.moveTo(-18, 0.4);
    ctx.lineTo(-45.5, 0.7);
    ctx.lineTo(-42, 2.4 + billOpen);
    ctx.lineTo(-18, 2.4 + billOpen);
    ctx.closePath();
    ctx.fillStyle = '#7f1d1d';
    ctx.fill();
  }

  ctx.save();
  ctx.translate(0, billOpen);
  ctx.beginPath();
  ctx.moveTo(-18, 0.8);
  ctx.bezierCurveTo(-27, 1.5, -37, 1.2, -43, 1.6);
  ctx.bezierCurveTo(-46, 3.4, -43, 7, -37, 8);
  ctx.bezierCurveTo(-30, 9, -22, 7, -17, 4.8);
  ctx.closePath();
  const lowerBill = ctx.createLinearGradient(-40, 2, -22, 10);
  lowerBill.addColorStop(0, '#fb923c');
  lowerBill.addColorStop(0.55, '#ea580c');
  lowerBill.addColorStop(1, '#c2410c');
  ctx.fillStyle = lowerBill;
  ctx.fill();
  ctx.strokeStyle = 'rgba(154,52,18,0.55)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();

  ctx.beginPath();
  ctx.moveTo(-17, -8.5);
  ctx.bezierCurveTo(-27, -12.5, -39, -11.5, -47, -6.5);
  ctx.bezierCurveTo(-51, -4, -50.5, 0.2, -45.5, 1);
  ctx.bezierCurveTo(-36, 2.1, -26, 1.4, -17, 0.3);
  ctx.closePath();
  const upperBill = ctx.createLinearGradient(-42, -10, -22, 2);
  upperBill.addColorStop(0, '#fdba74');
  upperBill.addColorStop(0.42, '#fb923c');
  upperBill.addColorStop(1, '#f97316');
  ctx.fillStyle = upperBill;
  ctx.fill();
  ctx.strokeStyle = 'rgba(154,52,18,0.55)';
  ctx.lineWidth = 1.1;
  ctx.stroke();

  ctx.strokeStyle = 'rgba(255,255,255,0.48)';
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-43, -6.4);
  ctx.quadraticCurveTo(-34, -8.9, -25, -7);
  ctx.stroke();

  ctx.fillStyle = 'rgba(124,45,18,0.5)';
  ctx.beginPath();
  ctx.ellipse(-28, -5.8, 1.2, 0.8, -0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(154,52,18,0.4)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-19, 0.4);
  ctx.quadraticCurveTo(-29, 1.2, -39, 0.9);
  ctx.stroke();

  if (outfit === 'christmas') drawSantaHat(ctx);
  if (astronaut) drawHelmet(ctx);
  ctx.restore();
}

function drawDuck(
  ctx: CanvasRenderingContext2D,
  outfit: DuckOutfit,
  pose: DuckPose,
  playing: boolean,
) {
  const astronaut = outfit === 'astronaut';
  const walkAmp = playing ? 1 : 0.34;
  const walkWave = Math.sin(pose.walkPhase);
  const nearStride = walkWave * walkAmp;
  const farStride = -nearStride;
  const nearLift = Math.min(1, Math.max(0, nearStride) * 0.9 + pose.footLiftLeft);
  const farLift = Math.min(1, Math.max(0, farStride) * 0.9 + pose.footLiftRight);
  const nearFootX = -5 - nearStride * 10 - pose.footLiftLeft * 2.5;
  const farFootX = 9 - farStride * 10 - pose.footLiftRight * 2.5;
  const nearAnkleY = 50 - nearLift * 8;
  const farAnkleY = 50 - farLift * 8;
  const walkBob = -Math.abs(Math.sin(pose.walkPhase)) * (playing ? 2.4 : 0.9);
  const walkRoll = Math.sin(pose.walkPhase) * (playing ? 0.03 : 0.012);

  if (astronaut) {
    ctx.save();
    ctx.translate(34, -12);
    roundRectPath(ctx, 0, -8, 24, 41, 8);
    const pack = ctx.createLinearGradient(0, -8, 24, 33);
    pack.addColorStop(0, '#f8fafc');
    pack.addColorStop(0.55, '#cbd5e1');
    pack.addColorStop(1, '#94a3b8');
    ctx.fillStyle = pack;
    ctx.fill();
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    roundRectPath(ctx, 4.5, 6, 15, 7, 2.5);
    ctx.fillStyle = '#38bdf8';
    ctx.fill();
    ctx.fillStyle = '#34d399';
    ctx.beginPath();
    ctx.arc(8, 24, 1.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fb923c';
    ctx.beginPath();
    ctx.arc(15, 24, 1.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(7, -8);
    ctx.quadraticCurveTo(11, -15, 16, -8);
    ctx.stroke();
    ctx.restore();
  }

  // Tail feathers tuck behind the body and wiggle with the waddle cycle.
  ctx.save();
  ctx.translate(25, -9 + Math.sin(pose.walkPhase * 2 + 0.5) * 0.8);
  ctx.rotate(-0.12 + Math.sin(pose.walkPhase * 2) * 0.07);
  ctx.beginPath();
  ctx.moveTo(-6, 12);
  ctx.bezierCurveTo(2, -2, 14, -14, 27, -17);
  ctx.bezierCurveTo(25, -8, 23, -2, 19, 5);
  ctx.bezierCurveTo(13, 4, 7, 8, 2, 15);
  ctx.closePath();
  const tailGrad = ctx.createLinearGradient(0, -15, 18, 12);
  if (astronaut) {
    tailGrad.addColorStop(0, '#ffffff');
    tailGrad.addColorStop(1, '#94a3b8');
  } else {
    tailGrad.addColorStop(0, '#fff6b8');
    tailGrad.addColorStop(0.55, '#fde047');
    tailGrad.addColorStop(1, '#e3a008');
  }
  ctx.fillStyle = tailGrad;
  ctx.fill();
  ctx.strokeStyle = astronaut ? 'rgba(71,85,105,0.4)' : 'rgba(161,98,7,0.38)';
  ctx.lineWidth = 1.1;
  ctx.stroke();
  ctx.strokeStyle = astronaut ? 'rgba(100,116,139,0.45)' : 'rgba(180,110,0,0.34)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(8, 2);
  ctx.quadraticCurveTo(16, -4, 23, -8);
  ctx.stroke();
  ctx.restore();

  // Soft contact shadows anchor the walking feet to the ground.
  softEllipse(
    ctx,
    nearFootX - 2,
    56,
    16,
    4.4,
    `rgba(2,6,23,${(0.26 * (1 - nearLift * 0.45)).toFixed(3)})`,
    'rgba(2,6,23,0)',
  );
  softEllipse(
    ctx,
    farFootX + 1,
    55.5,
    14,
    4,
    `rgba(2,6,23,${(0.2 * (1 - farLift * 0.45)).toFixed(3)})`,
    'rgba(2,6,23,0)',
  );

  drawLeg(ctx, 10, 29, farFootX, farAnkleY, farLift, true, astronaut);
  drawFoot(ctx, farFootX, farAnkleY, farLift * 0.32, astronaut, true);
  drawLeg(ctx, -4, 30, nearFootX, nearAnkleY, nearLift, false, astronaut);
  drawFoot(ctx, nearFootX, nearAnkleY, nearLift * 0.32, astronaut, false);

  ctx.save();
  ctx.translate(0, walkBob);
  ctx.rotate(walkRoll);

  duckBodyPath(ctx);
  const bodyGrad = ctx.createLinearGradient(-30, -30, 30, 42);
  if (astronaut) {
    bodyGrad.addColorStop(0, '#ffffff');
    bodyGrad.addColorStop(0.42, '#f1f5f9');
    bodyGrad.addColorStop(0.78, '#cbd5e1');
    bodyGrad.addColorStop(1, '#94a3b8');
  } else {
    bodyGrad.addColorStop(0, '#fff6b8');
    bodyGrad.addColorStop(0.34, '#fde047');
    bodyGrad.addColorStop(0.72, '#f5c211');
    bodyGrad.addColorStop(1, '#d99a05');
  }
  ctx.fillStyle = bodyGrad;
  ctx.fill();
  ctx.strokeStyle = astronaut ? 'rgba(71,85,105,0.42)' : 'rgba(146,84,0,0.32)';
  ctx.lineWidth = 1.35;
  ctx.stroke();

  ctx.save();
  duckBodyPath(ctx);
  ctx.clip();
  softEllipse(ctx, -18, -10, 35, 29, 'rgba(255,255,255,0.48)', 'rgba(255,255,255,0)');
  softEllipse(ctx, 20, 34, 44, 25, 'rgba(146,64,14,0.22)', 'rgba(146,64,14,0)');
  if (astronaut) {
    ctx.beginPath();
    ctx.moveTo(-48, 18);
    ctx.quadraticCurveTo(0, 28, 50, 12);
    ctx.lineTo(50, 23);
    ctx.quadraticCurveTo(0, 39, -48, 28);
    ctx.closePath();
    ctx.fillStyle = 'rgba(56,189,248,0.85)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.65)';
    ctx.lineWidth = 1;
    ctx.stroke();

    roundRectPath(ctx, -30, 9, 22, 16, 4);
    ctx.fillStyle = '#1e293b';
    ctx.fill();
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 1;
    ctx.stroke();
    const panelLights: [number, string][] = [[-25, '#fb923c'], [-19, '#38bdf8'], [-13, '#34d399']];
    for (const [lx, color] of panelLights) {
      ctx.beginPath();
      ctx.arc(lx, 15, 1.8, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    }
    ctx.strokeStyle = '#94a3b8';
    ctx.beginPath();
    ctx.moveTo(-26, 20.5);
    ctx.lineTo(-12, 20.5);
    ctx.stroke();
  } else {
    ctx.strokeStyle = 'rgba(255,255,255,0.38)';
    ctx.lineWidth = 1.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-24, 4);
    ctx.quadraticCurveTo(-15, 12, -19, 21);
    ctx.moveTo(-10, 14);
    ctx.quadraticCurveTo(0, 19, 4, 13);
    ctx.stroke();
  }
  ctx.restore();

  drawWing(ctx, outfit, pose);
  if (outfit === 'christmas') drawScarf(ctx);
  drawHead(ctx, outfit, pose, playing);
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
  softEllipse(
    ctx,
    150 + pose.sway,
    149,
    52 * shadowScale,
    12 * shadowScale,
    outfit === 'normal' ? 'rgba(20,83,45,0.36)' : 'rgba(2,6,23,0.45)',
    'rgba(0,0,0,0)',
  );

  ctx.save();
  ctx.translate(150 + pose.sway, 92 + pose.bounce);
  ctx.rotate(pose.tilt);
  ctx.scale(pose.scaleX, pose.scaleY);
  drawDuck(ctx, outfit, pose, playing);
  ctx.restore();

  drawActionFx(ctx, action, pose, beat, playing, accent);
  drawHud(ctx, features, beat, playing, beatsPerBar, accent);
}

export function DuckView({ target, targetName, accent, compact, effect }: DuckViewProps) {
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
      const fftRaw = engine.getAnalyser(target, 'fft')?.getValue();
      const fft = fftRaw ? mergeAnalyserChannels(fftRaw, 'db') : null;
      const waveRaw = engine.getAnalyser(target, 'waveform')?.getValue();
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
  }, [accent, beatsPerBar, target]);

  const setOutfit = (next: DuckOutfit) => {
    if (next === outfit) return;
    updateEffect(target, effect.id, {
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
          aria-label={`Animated dancing duck for ${targetName} wearing the ${outfitLabel} outfit`}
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
