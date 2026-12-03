import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Volume2, Mic, Accessibility } from 'lucide-react';

interface BootScreenProps {
  onComplete: () => void;
  isReboot?: boolean;
}

export const playStartupChime = () => {
  try {
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();
    
    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(0, ctx.currentTime);
    masterGain.gain.linearRampToValueAtTime(0.3, ctx.currentTime + 0.3);
    masterGain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 3.8);
    masterGain.connect(ctx.destination);

    const padNotes = [103.83, 155.56, 261.63, 311.13];
    padNotes.forEach((freq) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, ctx.currentTime);
      gain.gain.setValueAtTime(0, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0.06, ctx.currentTime + 0.8);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 3.5);
      osc.connect(gain);
      gain.connect(masterGain);
      osc.start();
      osc.stop(ctx.currentTime + 3.8);
    });

    const chimes = [311.13, 415.30, 466.16, 622.25];
    const delays = [0.4, 0.7, 1.0, 1.3];

    chimes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, ctx.currentTime + delays[idx]);
      gain.gain.setValueAtTime(0, ctx.currentTime + delays[idx]);
      gain.gain.linearRampToValueAtTime(0.12, ctx.currentTime + delays[idx] + 0.05);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + delays[idx] + 1.6);
      osc.connect(gain);
      gain.connect(masterGain);
      osc.start(ctx.currentTime + delays[idx]);
      osc.stop(ctx.currentTime + delays[idx] + 1.8);
    });
  } catch (e) {
    console.error('Web Audio startup chime failed:', e);
  }
};

export const BootScreen: React.FC<BootScreenProps> = ({ onComplete, isReboot = false }) => {
  const [msgIndex, setMsgIndex] = useState<number>(0);
  const [progress, setProgress] = useState<number>(0);

  const messages = isReboot
    ? [
        '再起動しています...',
        'システム構成を準備中...',
        'デスクトップを再読み込みしています...',
        'まもなく完了します',
      ]
    : [
        '準備しています...',
        'デスクトップ環境を構成しています...',
        '設定とストレージを適用中...',
        'ようこそ',
      ];

  useEffect(() => {
    playStartupChime();

    const msgTimer = setInterval(() => {
      setMsgIndex((prev) => {
        if (prev < messages.length - 1) return prev + 1;
        return prev;
      });
    }, 900);

    const progressTimer = setInterval(() => {
      setProgress((prev) => {
        if (prev >= 100) {
          clearInterval(progressTimer);
          return 100;
        }
        return prev + 3;
      });
    }, 90);

    const finishTimer = setTimeout(() => {
      onComplete();
    }, 3600);

    return () => {
      clearInterval(msgTimer);
      clearInterval(progressTimer);
      clearTimeout(finishTimer);
    };
  }, []);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, scale: 1.03, filter: 'blur(10px)' }}
      transition={{ duration: 0.55, ease: 'easeInOut' }}
      className="fixed inset-0 z-[999999] bg-[#140310] text-white flex flex-col justify-between select-none ubuntu-shell overflow-hidden"
      id="webos-boot-screen"
    >
      {/* Subtle radial aubergine glow */}
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_42%,rgba(119,33,111,0.32)_0%,rgba(44,0,30,0.45)_42%,transparent_75%)] pointer-events-none" />

      {/* Top minimal bar */}
      <div className="relative z-10 w-full h-9 flex items-center justify-between px-5 text-[11px] text-white/55">
        <span>{isReboot ? 'Rebooting Session' : 'Starting Session'}</span>
        <span>web-os-ver2027.05r2</span>
      </div>

      {/* Main Plymouth-style Center */}
      <main className="relative z-10 flex-1 w-full max-w-2xl mx-auto px-6 flex flex-col justify-center items-center text-center gap-7">
        {/* Ubuntu-inspired geometric emblem ring + spinner */}
        <div className="relative w-16 h-16 flex items-center justify-center">
          <div className="absolute inset-0 rounded-full border-[3px] border-white/12" />
          <motion.div
            animate={{ rotate: 360 }}
            transition={{ repeat: Infinity, duration: 1.05, ease: 'linear' }}
            className="absolute inset-0 rounded-full border-[3px] border-[#E95420] border-t-transparent shadow-[0_0_20px_rgba(233,84,32,0.45)]"
          />
          <div className="w-3 h-3 rounded-full bg-[#E95420]/90" />
        </div>

        <div className="space-y-2">
          <h1 className="text-3xl sm:text-4xl font-light tracking-tight text-white">
            ubuntu <span className="text-[#E95420] font-normal">web</span>
          </h1>
          <p className="text-xs text-white/50 tracking-wider">
            web-os-ver2027.05r2
          </p>
        </div>

        <div className="h-7 flex items-center justify-center">
          <AnimatePresence mode="wait">
            <motion.p
              key={msgIndex}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.25 }}
              className="text-sm font-normal text-orange-100/80"
            >
              {messages[msgIndex]}
            </motion.p>
          </AnimatePresence>
        </div>

        <div className="w-56 bg-white/10 h-1 rounded-full overflow-hidden">
          <motion.div
            className="bg-[#E95420] h-full rounded-full transition-all duration-100 ease-out"
            style={{ width: `${progress}%` }}
          />
        </div>
      </main>

      {/* Quiet Plymouth Footer */}
      <footer className="relative z-10 w-full py-3.5 px-6 flex items-center justify-between text-[11px] text-white/45 border-t border-white/5">
        <span>GNOME Desktop Environment</span>
        <div className="flex items-center gap-3.5">
          <Accessibility className="w-3.5 h-3.5" />
          <Mic className="w-3.5 h-3.5" />
          <Volume2 className="w-3.5 h-3.5" />
        </div>
      </footer>
    </motion.div>
  );
};
