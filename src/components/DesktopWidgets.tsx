import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Sun, CloudSun, CloudRain, Cloud, StickyNote, X, GripHorizontal
} from 'lucide-react';
import { SettingsState } from '../types';
import { WEATHER_DATA } from '../data/weather';
import { AnalogClock } from './AnalogClock';

interface DesktopWidgetsProps {
  settings: SettingsState;
  onUpdateSettings: (newSettings: SettingsState) => void;
  isDarkTheme?: boolean;
  language?: 'ja' | 'en';
  isTaskbarHidden?: boolean;
}

interface Position {
  x: number;
  y: number;
}

type WidgetId = 'weather' | 'clock' | 'notes';

export const DesktopWidgets: React.FC<DesktopWidgetsProps> = ({
  settings,
  onUpdateSettings,
  language = 'ja',
  isTaskbarHidden = false,
}) => {
  const isJa = language === 'ja';
  const isUbuntu = (settings.osTheme || 'ubuntu') === 'ubuntu';

  const [now, setNow] = useState(new Date());
  const [draggingId, setDraggingId] = useState<WidgetId | null>(null);

  const [quickNote, setQuickNote] = useState(() => {
    try {
      return localStorage.getItem('abord_start_quick_note') || (isJa ? '・重要タスクをメモ\n・新機能をチェック' : '• Important task notes\n• Check new updates');
    } catch {
      return '• Quick note';
    }
  });

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const handleStorage = () => {
      try {
        const val = localStorage.getItem('abord_start_quick_note');
        if (val !== null) setQuickNote(val);
      } catch (e) {
        console.error(e);
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const handleNoteChange = (text: string) => {
    setQuickNote(text);
    try {
      localStorage.setItem('abord_start_quick_note', text);
    } catch (e) {
      console.error(e);
    }
  };

  const getBounds = useCallback(
    (widgetWidth = 256, widgetHeight = 160) => {
      const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
      const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
      const minX = isUbuntu && !isTaskbarHidden ? 72 : 8;
      const minY = isUbuntu && !isTaskbarHidden ? 40 : 8;
      const bottomReserve = !isUbuntu && !isTaskbarHidden ? 56 : 8;
      const maxX = Math.max(minX, vw - widgetWidth - 8);
      const maxY = Math.max(minY, vh - bottomReserve - widgetHeight - 8);
      return { minX, minY, maxX, maxY };
    },
    [isUbuntu, isTaskbarHidden]
  );

  const clampPos = useCallback(
    (pos: Position, width = 256, height = 160): Position => {
      const { minX, minY, maxX, maxY } = getBounds(width, height);
      return {
        x: Math.round(Math.max(minX, Math.min(maxX, pos.x))),
        y: Math.round(Math.max(minY, Math.min(maxY, pos.y))),
      };
    },
    [getBounds]
  );

  const getDefaultPositions = useCallback((): Record<WidgetId, Position> => {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const minX = isUbuntu && !isTaskbarHidden ? 84 : 20;
    const minY = isUbuntu && !isTaskbarHidden ? 44 : 20;
    if (vw < 900) {
      return {
        weather: clampPos({ x: minX, y: minY }, 256, 175),
        clock: clampPos({ x: minX, y: minY + 190 }, 224, 130),
        notes: clampPos({ x: minX, y: minY + 335 }, 256, 165),
      };
    }
    return {
      weather: clampPos({ x: Math.max(minX, 160), y: minY }, 256, 175),
      clock: clampPos({ x: Math.max(minX, 436), y: minY }, 224, 130),
      notes: clampPos({ x: Math.max(minX, 680), y: minY }, 256, 165),
    };
  }, [clampPos, isTaskbarHidden, isUbuntu]);

  const [positions, setPositions] = useState<Record<WidgetId, Position>>(() => {
    const defaults = getDefaultPositions();
    try {
      const saved = localStorage.getItem('abord_desktop_widget_positions');
      const raw = saved ? JSON.parse(saved) : settings.desktopWidgetPositions;
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        return {
          weather: raw.weather ? clampPos(raw.weather, 256, 175) : defaults.weather,
          clock: raw.clock ? clampPos(raw.clock, 224, 130) : defaults.clock,
          notes: raw.notes ? clampPos(raw.notes, 256, 165) : defaults.notes,
        };
      }
    } catch {
      // Fallback to defaults
    }
    return defaults;
  });

  const positionsRef = useRef(positions);
  positionsRef.current = positions;

  // Keep widgets inside viewport when window resizes or shell chrome changes
  useEffect(() => {
    const syncClamp = () => {
      setPositions((prev) => ({
        weather: clampPos(prev.weather, 256, 175),
        clock: clampPos(prev.clock, 224, 130),
        notes: clampPos(prev.notes, 256, 165),
      }));
    };
    syncClamp();
    window.addEventListener('resize', syncClamp);
    return () => window.removeEventListener('resize', syncClamp);
  }, [clampPos]);

  const dragStateRef = useRef<{
    id: WidgetId;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startX: number;
    startY: number;
    width: number;
    height: number;
  } | null>(null);

  const persistPositions = useCallback((nextPositions: Record<WidgetId, Position>) => {
    try {
      localStorage.setItem('abord_desktop_widget_positions', JSON.stringify(nextPositions));
    } catch (err) {
      console.error(err);
    }
  }, []);

  const handleWidgetPointerDown = (widgetId: WidgetId, e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, input, textarea, select, a, [data-no-drag="true"]')) {
      return;
    }

    e.stopPropagation();
    const cardEl = e.currentTarget;
    const currentPos = positionsRef.current[widgetId] || getDefaultPositions()[widgetId];

    dragStateRef.current = {
      id: widgetId,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startX: currentPos.x,
      startY: currentPos.y,
      width: cardEl.offsetWidth || 256,
      height: cardEl.offsetHeight || 160,
    };
    setDraggingId(widgetId);

    const handlePointerMove = (moveEvent: PointerEvent) => {
      const drag = dragStateRef.current;
      if (!drag || moveEvent.pointerId !== drag.pointerId) return;
      const dx = moveEvent.clientX - drag.startClientX;
      const dy = moveEvent.clientY - drag.startClientY;
      const clamped = clampPos(
        { x: drag.startX + dx, y: drag.startY + dy },
        drag.width,
        drag.height
      );

      setPositions((prev) => {
        const next = { ...prev, [drag.id]: clamped };
        positionsRef.current = next;
        return next;
      });
    };

    const finishDrag = (endEvent: PointerEvent) => {
      const drag = dragStateRef.current;
      if (!drag || endEvent.pointerId !== drag.pointerId) return;
      dragStateRef.current = null;
      setDraggingId(null);
      persistPositions(positionsRef.current);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', finishDrag);
      window.removeEventListener('pointercancel', finishDrag);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', finishDrag);
  };

  const weatherCity = settings.weatherCity || 'Tokyo';
  const cityData = WEATHER_DATA[weatherCity] || WEATHER_DATA.Tokyo;
  const formattedTime = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const formattedDate = now.toLocaleDateString(isJa ? 'ja-JP' : 'en-US', { month: 'short', day: 'numeric', weekday: 'short' });

  const showWeather = settings.showDesktopWeatherWidget ?? false;
  const showClock = settings.showDesktopClockWidget ?? false;
  const showNotes = settings.showDesktopNotesWidget ?? false;

  if (!showWeather && !showClock && !showNotes) {
    return null;
  }

  return (
    <div className="absolute inset-0 pointer-events-none z-[25] select-none overflow-hidden" id="desktop-widgets-canvas">
      {/* DESKTOP WEATHER WIDGET */}
      {showWeather && (
        <div
          onPointerDown={(e) => handleWidgetPointerDown('weather', e)}
          style={{
            position: 'absolute',
            left: `${positions.weather?.x ?? 160}px`,
            top: `${positions.weather?.y ?? 44}px`,
            zIndex: draggingId === 'weather' ? 40 : 25,
          }}
          className={`pointer-events-auto w-64 bg-gradient-to-br from-slate-900/80 via-indigo-950/80 to-blue-950/80 backdrop-blur-md border rounded-2xl p-3.5 shadow-2xl text-white group touch-none cursor-grab active:cursor-grabbing transition-shadow ${
            draggingId === 'weather'
              ? 'border-blue-400 ring-2 ring-blue-400/30 shadow-blue-950/60 scale-[1.01]'
              : 'border-white/15 hover:border-blue-400/50'
          }`}
          id="desktop-widget-weather"
        >
          {/* Header Bar */}
          <div className="flex items-center justify-between pb-2 mb-2 border-b border-white/10">
            <div className="flex items-center gap-1.5 text-xs font-bold text-sky-200">
              <GripHorizontal className="w-3.5 h-3.5 text-sky-300/70 group-hover:text-sky-300" />
              <span>{isJa ? '天気予報' : 'Weather'}</span>
              <span className="text-[9px] bg-sky-500/20 text-sky-200 px-1.5 py-0.2 rounded font-mono">
                {weatherCity}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onUpdateSettings({ ...settings, showDesktopWeatherWidget: false })}
              className="p-1 rounded-full hover:bg-white/10 text-gray-400 hover:text-white transition-colors cursor-pointer"
              title={isJa ? 'デスクトップから削除' : 'Hide from Desktop'}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Weather Details */}
          <div className="flex items-start justify-between">
            <div>
              <div className="text-2xl font-black text-white tracking-tight">{cityData.temp}</div>
              <p className="text-xs text-sky-200 font-medium">
                {isJa ? cityData.conditionJa : cityData.conditionEn}
              </p>
            </div>
            <div>
              {cityData.iconType === 'sun' && <Sun className="w-8 h-8 text-amber-300 drop-shadow-md" />}
              {cityData.iconType === 'cloud-sun' && <CloudSun className="w-8 h-8 text-sky-200 drop-shadow-md" />}
              {cityData.iconType === 'rain' && <CloudRain className="w-8 h-8 text-sky-300 drop-shadow-md" />}
              {cityData.iconType === 'cloud' && <Cloud className="w-8 h-8 text-gray-300 drop-shadow-md" />}
            </div>
          </div>

          <div className="mt-2.5 pt-2 border-t border-white/10 grid grid-cols-3 text-[10px] text-sky-200/80 font-mono text-center">
            <div>
              <span className="block opacity-60">最高/最低</span>
              <span className="font-bold text-white">{cityData.highLow}</span>
            </div>
            <div>
              <span className="block opacity-60">湿度</span>
              <span className="font-bold text-white">{cityData.humidity}</span>
            </div>
            <div>
              <span className="block opacity-60">風速</span>
              <span className="font-bold text-white">{cityData.wind}</span>
            </div>
          </div>
        </div>
      )}

      {/* DESKTOP CLOCK WIDGET */}
      {showClock && (
        <div
          onPointerDown={(e) => handleWidgetPointerDown('clock', e)}
          style={{
            position: 'absolute',
            left: `${positions.clock?.x ?? 436}px`,
            top: `${positions.clock?.y ?? 44}px`,
            zIndex: draggingId === 'clock' ? 40 : 25,
          }}
          className={`pointer-events-auto w-56 bg-gradient-to-br from-slate-900/80 via-purple-950/80 to-slate-950/80 backdrop-blur-md border rounded-2xl p-3.5 shadow-2xl text-white group touch-none cursor-grab active:cursor-grabbing transition-shadow ${
            draggingId === 'clock'
              ? 'border-purple-400 ring-2 ring-purple-400/30 shadow-purple-950/60 scale-[1.01]'
              : 'border-white/15 hover:border-purple-400/50'
          }`}
          id="desktop-widget-clock"
        >
          {/* Header Bar */}
          <div className="flex items-center justify-between pb-2 mb-2 border-b border-white/10">
            <div className="flex items-center gap-1.5 text-xs font-bold text-purple-200">
              <GripHorizontal className="w-3.5 h-3.5 text-purple-300/70 group-hover:text-purple-300" />
              <span>{isJa ? '時計 & 日付' : 'Clock & Date'}</span>
            </div>
            <button
              type="button"
              onClick={() => onUpdateSettings({ ...settings, showDesktopClockWidget: false })}
              className="p-1 rounded-full hover:bg-white/10 text-gray-400 hover:text-white transition-colors cursor-pointer"
              title={isJa ? 'デスクトップから削除' : 'Hide from Desktop'}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {settings.clockWidgetType === 'analog' ? (
            <div className="flex items-center justify-between gap-3 py-1 px-1">
              <AnalogClock date={now} size={64} />
              <div className="text-right flex-1 min-w-0">
                <p className="text-lg font-black text-white font-mono tracking-wider">{formattedTime}</p>
                <p className="text-xs text-purple-200 font-semibold mt-0.5">{formattedDate}</p>
              </div>
            </div>
          ) : (
            <div className="text-center py-1">
              <p className="text-2xl font-black text-white font-mono tracking-wider text-shadow-sm">{formattedTime}</p>
              <p className="text-xs text-purple-200 font-semibold mt-0.5">{formattedDate}</p>
            </div>
          )}
        </div>
      )}

      {/* DESKTOP QUICK STICKY NOTES WIDGET */}
      {showNotes && (
        <div
          onPointerDown={(e) => handleWidgetPointerDown('notes', e)}
          style={{
            position: 'absolute',
            left: `${positions.notes?.x ?? 680}px`,
            top: `${positions.notes?.y ?? 44}px`,
            zIndex: draggingId === 'notes' ? 40 : 25,
          }}
          className={`pointer-events-auto w-64 bg-gradient-to-br from-amber-900/85 via-amber-950/85 to-zinc-900/85 backdrop-blur-md border rounded-2xl p-3.5 shadow-2xl text-white group touch-none cursor-grab active:cursor-grabbing transition-shadow ${
            draggingId === 'notes'
              ? 'border-amber-400 ring-2 ring-amber-400/30 shadow-amber-950/60 scale-[1.01]'
              : 'border-amber-500/30 hover:border-amber-400/60'
          }`}
          id="desktop-widget-notes"
        >
          {/* Header Bar */}
          <div className="flex items-center justify-between pb-2 mb-2 border-b border-amber-500/20">
            <div className="flex items-center gap-1.5 text-xs font-bold text-amber-200">
              <GripHorizontal className="w-3.5 h-3.5 text-amber-300/70 group-hover:text-amber-300" />
              <StickyNote className="w-3.5 h-3.5 text-amber-400" />
              <span>{isJa ? 'クイックメモ' : 'Desktop Memo'}</span>
            </div>
            <button
              type="button"
              onClick={() => onUpdateSettings({ ...settings, showDesktopNotesWidget: false })}
              className="p-1 rounded-full hover:bg-white/10 text-gray-400 hover:text-white transition-colors cursor-pointer"
              title={isJa ? 'デスクトップから削除' : 'Hide from Desktop'}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <textarea
            value={quickNote}
            onChange={(e) => handleNoteChange(e.target.value)}
            onPointerDown={(e) => e.stopPropagation()}
            placeholder={isJa ? 'メモを入力...' : 'Type notes here...'}
            className="w-full h-24 bg-black/30 text-amber-100 placeholder-amber-200/40 text-xs p-2.5 rounded-xl resize-none border border-amber-500/20 outline-none focus:border-amber-400/60 focus:bg-black/45 custom-scrollbar font-sans touch-auto select-text cursor-text"
          />
        </div>
      )}
    </div>
  );
};
