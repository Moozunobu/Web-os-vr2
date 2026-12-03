import React, { useState, useEffect } from 'react';
import { motion } from 'motion/react';
import { Lock, ArrowRight, User, Wifi, Volume2, Battery } from 'lucide-react';
import { UBUNTU_YARU_FALLBACK_SVG, WALLPAPERS } from '../types';

interface LockScreenProps {
  username: string;
  password?: string;
  wallpaper: string;
  language?: 'ja' | 'en';
  timezone?: string;
  onUnlock: () => void;
}

export const LockScreen: React.FC<LockScreenProps> = ({
  username,
  password = '',
  wallpaper,
  language = 'ja',
  timezone = 'Asia/Tokyo',
  onUnlock,
}) => {
  const [inputPassword, setInputPassword] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [time, setTime] = useState(new Date());
  const [isPromptVisible, setIsPromptVisible] = useState(!password);
  const [wallpaperSrc, setWallpaperSrc] = useState<string>(wallpaper || WALLPAPERS[0].url);

  useEffect(() => {
    setWallpaperSrc(wallpaper || WALLPAPERS[0].url);
  }, [wallpaper]);

  const isJa = language === 'ja';

  useEffect(() => {
    const timer = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const handleUnlockSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!password || inputPassword === password) {
      setErrorMsg('');
      onUnlock();
    } else {
      setErrorMsg(isJa ? 'パスワードが正しくありません。' : 'Incorrect password. Try again.');
      setInputPassword('');
    }
  };

  const formattedTime = time.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: timezone,
  });

  const formattedDate = time.toLocaleDateString(isJa ? 'ja-JP' : 'en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: timezone,
  });

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, scale: 0.98 }}
      transition={{ duration: 0.25 }}
      className="fixed inset-0 z-[999990] flex flex-col justify-between ubuntu-shell select-none overflow-hidden"
      style={{
        background: 'linear-gradient(135deg, #2c001e 0%, #5e2750 48%, #77216f 82%, #e95420 100%)',
      }}
      onClick={() => {
        if (!isPromptVisible) setIsPromptVisible(true);
      }}
      id="webos-lock-screen"
    >
      <img
        src={wallpaperSrc}
        alt=""
        draggable={false}
        onError={() => {
          if (wallpaperSrc !== WALLPAPERS[0].url) {
            setWallpaperSrc(WALLPAPERS[0].url);
          } else if (wallpaperSrc !== UBUNTU_YARU_FALLBACK_SVG) {
            setWallpaperSrc(UBUNTU_YARU_FALLBACK_SVG);
          }
        }}
        className="absolute inset-0 w-full h-full object-cover pointer-events-none select-none"
      />
      {/* GNOME GDM Blur Scrim */}
      <div
        className={`absolute inset-0 transition-all duration-300 ${
          isPromptVisible ? 'bg-[#1c1018]/75 backdrop-blur-2xl' : 'bg-black/35 backdrop-blur-xs'
        }`}
      />

      {/* GNOME Top Bar on Lock Screen */}
      <div className="relative z-10 w-full h-8 px-4 flex items-center justify-between text-xs text-white/90 bg-black/30">
        <span className="opacity-75">Ubuntu</span>
        <span className="font-medium tabular-nums">{formattedTime}</span>
        <div className="flex items-center gap-2.5 opacity-85">
          <Wifi className="w-3.5 h-3.5" />
          <Volume2 className="w-3.5 h-3.5" />
          <Battery className="w-3.5 h-3.5" />
        </div>
      </div>

      {/* Center GNOME GDM Lock Shield / Login Card */}
      <div className="relative z-10 my-auto flex flex-col items-center justify-center text-white px-6">
        {!isPromptVisible ? (
          <div className="flex flex-col items-center text-center gap-4 cursor-pointer">
            <h1 className="text-7xl sm:text-8xl font-light tracking-tight tabular-nums drop-shadow-md">
              {formattedTime}
            </h1>
            <p className="text-lg sm:text-xl font-normal opacity-90">{formattedDate}</p>
            <div className="mt-8 flex items-center gap-2 px-4 py-1.5 rounded-full bg-white/10 border border-white/15 text-xs font-medium opacity-85 hover:opacity-100 transition-opacity">
              <Lock className="w-3.5 h-3.5" />
              <span>{isJa ? 'クリックしてロック解除' : 'Click to unlock'}</span>
            </div>
          </div>
        ) : (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="flex flex-col items-center max-w-xs w-full space-y-5"
          >
            {/* User Avatar Circle */}
            <div className="w-24 h-24 rounded-full bg-gradient-to-br from-[#E95420] to-[#77216f] text-white flex items-center justify-center font-bold text-3xl shadow-xl border-2 border-white/25">
              <User className="w-11 h-11" />
            </div>

            <div className="text-center space-y-0.5">
              <h2 className="text-xl font-medium tracking-tight">{username || (isJa ? 'ユーザー' : 'User')}</h2>
              <p className="text-xs text-white/55">{formattedDate}</p>
            </div>

            {password ? (
              <form onSubmit={handleUnlockSubmit} className="w-full space-y-3">
                <div className="relative flex items-center">
                  <input
                    type="password"
                    placeholder={isJa ? 'パスワード' : 'Password'}
                    value={inputPassword}
                    onChange={(e) => setInputPassword(e.target.value)}
                    autoFocus
                    className="w-full px-4 py-2.5 pr-11 rounded-full bg-white/12 border border-white/20 text-white placeholder-white/50 text-sm outline-none focus:border-[#E95420] focus:ring-2 focus:ring-[#E95420]/35 transition-all"
                    id="lockscreen-input-password"
                  />
                  <button
                    type="submit"
                    className="absolute right-1.5 p-1.5 bg-[#E95420] hover:bg-[#f06435] text-white rounded-full transition-colors cursor-pointer"
                  >
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>

                {errorMsg && (
                  <p className="text-xs text-rose-300 font-medium text-center">
                    {errorMsg}
                  </p>
                )}
              </form>
            ) : (
              <button
                onClick={onUnlock}
                className="w-full py-2.5 bg-[#E95420] hover:bg-[#f06435] text-white font-medium rounded-full text-sm transition-colors shadow-lg flex items-center justify-center gap-2 cursor-pointer"
                id="lockscreen-btn-signin"
              >
                <span>{isJa ? 'サインイン' : 'Sign In'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            )}
          </motion.div>
        )}
      </div>

      {/* Bottom Status */}
      <div className="relative z-10 pb-5 text-white/55 text-xs text-center font-normal">
        Ubuntu Desktop · web-os-ver2027.05r2
      </div>
    </motion.div>
  );
};
