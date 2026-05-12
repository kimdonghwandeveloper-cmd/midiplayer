import React, { useRef, useEffect } from 'react';

export interface NoteEvent {
  key: number;
  channel: number;
  start: number;
  end: number;
}

interface VisualizerProps {
  timeView: Float32Array;
  notes: NoteEvent[];
}

const CHANNEL_COLORS = [
  '#ff0055', // pink
  '#00ffff', // cyan
  '#ffbb00', // orange
  '#bb00ff', // purple
  '#00ff66', // neon green
  '#ff0033', // red
  '#ffff00', // yellow
  '#0088ff', // blue
];

const MIN_KEY = 21; // A0
const MAX_KEY = 108; // C8
const NUM_KEYS = MAX_KEY - MIN_KEY + 1;

export default function Visualizer({ timeView, notes }: VisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animationFrameId: number;

    const resize = () => {
      // Set to actual pixel size of the window to keep it crisp
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    };
    window.addEventListener('resize', resize);
    resize();

    const draw = () => {
      const time = timeView[0];
      const width = canvas.width;
      const height = canvas.height;
      const pianoWidth = 80;
      const viewWidth = width - pianoWidth;
      const keyHeight = height / NUM_KEYS;
      const TIME_WINDOW_SEC = 3.0; // 3 seconds visible ahead

      // Clear background
      ctx.fillStyle = '#050505';
      ctx.fillRect(0, 0, width, height);

      // Add subtle scanlines effect
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.03)';
      ctx.lineWidth = 1;
      for (let i = 0; i < height; i += 4) {
        ctx.beginPath();
        ctx.moveTo(0, i);
        ctx.lineTo(width, i);
        ctx.stroke();
      }

      // Draw subtle horizontal grid lines for octaves
      ctx.strokeStyle = '#1a1a1a';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i <= NUM_KEYS; i++) {
        const key = MIN_KEY + i;
        if (key % 12 === 0) { // C note
          const y = height - (i * keyHeight);
          ctx.moveTo(pianoWidth, y);
          ctx.lineTo(width, y);
        }
      }
      ctx.stroke();

      const activeKeys = new Map<number, string>();

      // Draw notes (Right to Left flow)
      for (let i = 0; i < notes.length; i++) {
        const n = notes[i];
        if (n.end < time) continue; // Passed
        if (n.start > time + TIME_WINDOW_SEC) break; // Too far in future (assuming notes are sorted)

        const color = CHANNEL_COLORS[n.channel % CHANNEL_COLORS.length];
        if (n.start <= time && n.end >= time) {
          activeKeys.set(n.key, color);
        }

        const startX = pianoWidth + ((n.start - time) / TIME_WINDOW_SEC) * viewWidth;
        const endX = pianoWidth + ((n.end - time) / TIME_WINDOW_SEC) * viewWidth;
        
        const drawX = Math.max(pianoWidth, startX);
        let drawW = endX - drawX;
        if (drawW < 2) drawW = 2; // min width

        const keyIndex = n.key - MIN_KEY;
        if (keyIndex < 0 || keyIndex >= NUM_KEYS) continue;

        const y = height - ((keyIndex + 1) * keyHeight);

        // Glow effect for notes
        ctx.save();
        ctx.shadowBlur = 15;
        ctx.shadowColor = color;
        ctx.fillStyle = color;
        ctx.fillRect(drawX, y + 1, drawW, Math.max(1, keyHeight - 2));
        
        // Add a brighter highlight on the left edge for a neon effect
        ctx.fillStyle = '#ffffff';
        ctx.shadowBlur = 5;
        ctx.fillRect(drawX, y + 1, 2, Math.max(1, keyHeight - 2));
        ctx.restore();
      }

      // Draw Active Key Glow (trailing into the screen)
      activeKeys.forEach((color, key) => {
        const keyIndex = key - MIN_KEY;
        const y = height - ((keyIndex + 1) * keyHeight);
        
        const r = parseInt(color.slice(1, 3), 16);
        const g = parseInt(color.slice(3, 5), 16);
        const b = parseInt(color.slice(5, 7), 16);
        const alphaColor = `rgba(${r}, ${g}, ${b}, 0.4)`;
        
        const grad = ctx.createLinearGradient(pianoWidth, 0, pianoWidth + 100, 0);
        grad.addColorStop(0, alphaColor);
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
        
        ctx.fillStyle = grad;
        ctx.fillRect(pianoWidth, y, 100, keyHeight);
      });

      // Draw Vertical Piano
      for (let i = 0; i < NUM_KEYS; i++) {
        const key = MIN_KEY + i;
        const noteClass = key % 12;
        const isBlack = [1, 3, 6, 8, 10].includes(noteClass);
        const y = height - ((i + 1) * keyHeight);

        const isActive = activeKeys.has(key);
        const activeColor = activeKeys.get(key);

        if (isBlack) {
          ctx.fillStyle = isActive ? (activeColor || '#ff0055') : '#111111';
          ctx.fillRect(0, y, pianoWidth * 0.65, keyHeight);
          ctx.strokeStyle = '#333333';
          ctx.lineWidth = 1;
          ctx.strokeRect(0, y, pianoWidth * 0.65, keyHeight);
        } else {
          ctx.fillStyle = isActive ? (activeColor || '#ffffff') : '#dddddd';
          ctx.fillRect(0, y, pianoWidth, keyHeight);
          ctx.strokeStyle = '#999999';
          ctx.lineWidth = 1;
          ctx.strokeRect(0, y, pianoWidth, keyHeight);
        }
      }

      animationFrameId = requestAnimationFrame(draw);
    };

    draw();

    return () => {
      window.removeEventListener('resize', resize);
      cancelAnimationFrame(animationFrameId);
    };
  }, [timeView, notes]);

  return (
    <canvas 
      ref={canvasRef} 
      className="absolute top-0 left-0 w-full h-full block z-0"
    />
  );
}
