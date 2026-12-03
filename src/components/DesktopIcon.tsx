import React, { useState, useEffect, useRef } from 'react';
import { AppIcon } from './AppIcon';
import { Edit2, Trash2, Folder, FolderPlus, MoveRight } from 'lucide-react';
import { clampMenuPosition } from '../utils/longPress';

interface DesktopIconProps {
  id: string; // AppID or file name
  title: string;
  icon: string;
  type: 'app' | 'file' | 'recycle' | 'folder';
  x: number;
  y: number;
  onOpen: () => void;
  onDragStop?: (id: string, newX: number, newY: number) => void;
  onRename?: (id: string, newTitle: string) => void;
  onDelete?: (id: string) => void;
  isPinned?: boolean;
  onTogglePin?: (id: string) => void;
  language?: 'ja' | 'en';
  folders?: { id: string; title: string }[];
  onMoveToFolder?: (itemId: string, folderId: string) => void;
}

export const DesktopIcon: React.FC<DesktopIconProps> = ({
  id,
  title,
  icon,
  type,
  x,
  y,
  onOpen,
  onDragStop,
  onRename,
  onDelete,
  isPinned,
  onTogglePin,
  language = 'ja',
  folders = [],
  onMoveToFolder,
}) => {
  const isJa = language === 'ja';
  const [clickCount, setClickCount] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [localPos, setLocalPos] = useState({ x, y });
  const [isEditing, setIsEditing] = useState(false);
  const [editTitle, setEditTitle] = useState(title);

  // Context Menu State
  const [showMenu, setShowMenu] = useState(false);
  const [menuPos, setMenuPos] = useState({ x: 0, y: 0 });

  const iconRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const isDraggingRef = useRef(false);
  const clickCountRef = useRef(0);
  const clickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastOpenedAtRef = useRef(0);
  const dragStartRef = useRef({ x: 0, y: 0, iconX: 0, iconY: 0 });
  const hasMovedRef = useRef(false);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTriggeredRef = useRef(false);
  const suppressClickUntilRef = useRef(0);

  // Keep local position in sync with props when not dragging
  useEffect(() => {
    if (!isDragging) {
      setLocalPos({ x, y });
    }
  }, [x, y, isDragging]);

  // Sync rename title
  useEffect(() => {
    setEditTitle(title);
  }, [title]);

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current) {
        clearTimeout(longPressTimerRef.current);
      }
      if (clickTimerRef.current) {
        clearTimeout(clickTimerRef.current);
      }
    };
  }, []);

  // Handle double clicking / opening (debounced so pointerup + dblclick never double-fire)
  const handleOpenAction = () => {
    if (isEditing) return;
    const now = Date.now();
    if (now - lastOpenedAtRef.current < 260) return;
    lastOpenedAtRef.current = now;
    onOpen();
  };

  // Pointer Down (Mouse & Touch)
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (isEditing) return;
    // Close context menu if open
    setShowMenu(false);

    // Only allow left click (button 0) for dragging
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressTriggeredRef.current = false;

    // Set dragging context synchronously in ref as well as visual state
    isDraggingRef.current = true;
    setIsDragging(true);
    hasMovedRef.current = false;
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      iconX: localPos.x,
      iconY: localPos.y,
    };

    try {
      iconRef.current?.setPointerCapture(e.pointerId);
    } catch {
      // Ignore pointer capture failures
    }

    // Set long press timer for touch / pen devices
    if (e.pointerType !== 'mouse') {
      const startX = e.clientX;
      const startY = e.clientY;
      longPressTimerRef.current = setTimeout(() => {
        longPressTimerRef.current = null;
        longPressTriggeredRef.current = true;
        suppressClickUntilRef.current = Date.now() + 900;
        isDraggingRef.current = false;
        setIsDragging(false);
        setMenuPos(clampMenuPosition(startX, startY, 190, 260));
        setShowMenu(true);
        if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
          try {
            navigator.vibrate(35);
          } catch {
            // Ignore
          }
        }
      }, 480);
    }
  };

  // Pointer Move
  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingRef.current || longPressTriggeredRef.current) return;

    const deltaX = e.clientX - dragStartRef.current.x;
    const deltaY = e.clientY - dragStartRef.current.y;
    const threshold = e.pointerType === 'mouse' ? 5 : 12;

    if (!hasMovedRef.current && Math.hypot(deltaX, deltaY) <= threshold) {
      return;
    }

    hasMovedRef.current = true;
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }

    // Update real-time position
    setLocalPos({
      x: dragStartRef.current.iconX + deltaX,
      y: dragStartRef.current.iconY + deltaY,
    });
  };

  // Pointer Up
  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }

    try {
      if (iconRef.current?.hasPointerCapture(e.pointerId)) {
        iconRef.current.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }

    if (longPressTriggeredRef.current) {
      isDraggingRef.current = false;
      setIsDragging(false);
      longPressTriggeredRef.current = false;
      suppressClickUntilRef.current = Date.now() + 450;
      return;
    }

    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    setIsDragging(false);

    // If it was just a quick tap/click without moving
    if (!hasMovedRef.current) {
      if (clickTimerRef.current) {
        clearTimeout(clickTimerRef.current);
        clickTimerRef.current = null;
      }
      clickCountRef.current += 1;
      setClickCount(clickCountRef.current);

      if (clickCountRef.current >= 2) {
        clickCountRef.current = 0;
        setClickCount(0);
        handleOpenAction();
      } else {
        clickTimerRef.current = setTimeout(() => {
          clickCountRef.current = 0;
          setClickCount(0);
          clickTimerRef.current = null;
        }, 350);
      }
    } else {
      // Trigger update to parent state on drag end
      const finalX = Math.max(0, Math.min(window.innerWidth - 80, localPos.x));
      const finalY = Math.max(0, Math.min(window.innerHeight - 130, localPos.y));
      if (onDragStop) {
        onDragStop(id, finalX, finalY);
      }
    }
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    try {
      if (iconRef.current?.hasPointerCapture(e.pointerId)) {
        iconRef.current.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
    longPressTriggeredRef.current = false;
    isDraggingRef.current = false;
    setIsDragging(false);
  };

  // Handle Right Click (Desktop Context Menu)
  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (isEditing) return;
    setMenuPos(clampMenuPosition(e.clientX, e.clientY, 190, 260));
    setShowMenu(true);
  };

  // Handle Rename Submit
  const handleRenameSubmit = () => {
    setIsEditing(false);
    if (editTitle.trim() && editTitle.trim() !== title && onRename) {
      onRename(id, editTitle.trim());
    } else {
      setEditTitle(title);
    }
  };

  // Close context menu on outside pointerdown (avoids synthetic click race after touch long-press)
  useEffect(() => {
    if (!showMenu) return;
    const handleOutsidePointerDown = (e: PointerEvent) => {
      if (menuRef.current && menuRef.current.contains(e.target as Node)) return;
      if (longPressTriggeredRef.current || Date.now() < suppressClickUntilRef.current) return;
      setShowMenu(false);
    };
    window.addEventListener('pointerdown', handleOutsidePointerDown, true);
    return () => window.removeEventListener('pointerdown', handleOutsidePointerDown, true);
  }, [showMenu]);

  return (
    <>
      <div
        ref={iconRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onDoubleClick={(e) => {
          e.stopPropagation();
          handleOpenAction();
        }}
        onContextMenu={handleContextMenu}
        style={{
          position: 'absolute',
          left: `${localPos.x}px`,
          top: `${localPos.y}px`,
          touchAction: 'none', // Prevents default scrolling on iPad while dragging
          zIndex: isDragging ? 50 : 20,
        }}
        className={`flex flex-col items-center justify-center p-2 rounded-xl cursor-pointer w-22 text-center group transition-shadow duration-150 select-none border border-transparent ${
          isDragging
            ? 'bg-white/15 shadow-md border-white/10 opacity-90 scale-102'
            : 'hover:bg-white/10 hover:border-white/5 active:scale-95'
        }`}
        title={isJa ? `ダブルクリックで開く: ${title}` : `Double click to open ${title}`}
        id={`desktop-shortcut-${id}`}
      >
        <div className="w-12 h-12 mb-1.5 flex items-center justify-center select-none group-hover:scale-105 transition-transform duration-200">
          {type === 'file' && icon === 'doc-txt' ? (
            <AppIcon id="doc-txt" size={42} />
          ) : (
            <AppIcon id={icon} size={42} />
          )}
        </div>

        {isEditing ? (
          <div className="w-full px-1">
            <input
              type="text"
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  handleRenameSubmit();
                } else if (e.key === 'Escape') {
                  setIsEditing(false);
                  setEditTitle(title);
                }
              }}
              onBlur={handleRenameSubmit}
              className="text-[11px] leading-tight text-slate-800 font-semibold bg-white border border-blue-500 rounded px-1 py-0.5 focus:outline-none w-full text-center shadow-xs"
              autoFocus
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
            />
          </div>
        ) : (
          <span className="text-[11px] font-semibold text-white tracking-wide text-shadow-md truncate w-full px-1 leading-normal select-none">
            {title}
          </span>
        )}
      </div>

      {/* Floating Custom Context Menu */}
      {showMenu && (
        <div
          ref={menuRef}
          style={{
            position: 'fixed',
            left: `${menuPos.x}px`,
            top: `${menuPos.y}px`,
            zIndex: 9999,
          }}
          className="bg-white/95 backdrop-blur-md text-gray-800 rounded-lg shadow-xl border border-gray-200/50 py-1.5 min-w-[160px] text-xs font-medium animate-in fade-in zoom-in-95 duration-100"
          onPointerDown={(e) => e.stopPropagation()}
          onClickCapture={(e) => {
            if (longPressTriggeredRef.current || Date.now() < suppressClickUntilRef.current) {
              e.preventDefault();
              e.stopPropagation();
            }
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            onClick={() => {
              setShowMenu(false);
              onOpen();
            }}
            className="w-full text-left px-3.5 py-1.5 hover:bg-slate-100 flex items-center gap-2.5 transition-colors"
          >
            <span className="text-gray-400">📂</span>
            <span>{isJa ? '開く' : 'Open'}</span>
          </button>

          {type === 'app' && onTogglePin && (
            <button
              onClick={() => {
                setShowMenu(false);
                onTogglePin(id);
              }}
              className="w-full text-left px-3.5 py-1.5 hover:bg-slate-100 flex items-center gap-2.5 transition-colors text-gray-700"
            >
              <span className="text-gray-400">{isPinned ? '❌' : '📌'}</span>
              <span>{isPinned ? (isJa ? 'ピン留めを外す' : 'Unpin from taskbar') : (isJa ? 'タスクバーにピン留めする' : 'Pin to taskbar')}</span>
            </button>
          )}

          <button
            onClick={() => {
              setShowMenu(false);
              setIsEditing(true);
            }}
            className="w-full text-left px-3.5 py-1.5 hover:bg-slate-100 flex items-center gap-2.5 transition-colors text-gray-700"
          >
            <Edit2 className="w-3.5 h-3.5 text-gray-400" />
            <span>{isJa ? '名前の変更' : 'Rename'}</span>
          </button>

          {type !== 'folder' && type !== 'recycle' && folders.length > 0 && onMoveToFolder && (
            <div className="border-t border-gray-100 my-1 pt-1">
              <div className="px-3.5 py-1 text-[10px] font-bold text-gray-400 tracking-wider">
                {isJa ? 'フォルダへ移動' : 'Move to Folder'}
              </div>
              {folders.map((f) => (
                <button
                  key={f.id}
                  onClick={() => {
                    setShowMenu(false);
                    onMoveToFolder(id, f.id);
                  }}
                  className="w-full text-left px-3.5 py-1.5 hover:bg-slate-100 flex items-center justify-between transition-colors text-gray-700"
                >
                  <span className="flex items-center gap-2 truncate">
                    <Folder className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <span className="truncate">{f.title}</span>
                  </span>
                  <MoveRight className="w-3 h-3 text-gray-400 shrink-0" />
                </button>
              ))}
            </div>
          )}

          {type !== 'recycle' && onDelete && (
            <button
              onClick={() => {
                setShowMenu(false);
                onDelete(id);
              }}
              className="w-full text-left px-3.5 py-1.5 hover:bg-red-50 text-red-600 flex items-center gap-2.5 transition-colors border-t border-gray-100 mt-1"
            >
              <Trash2 className="w-3.5 h-3.5 text-red-400" />
              <span>{isJa ? '削除' : 'Delete'}</span>
            </button>
          )}
        </div>
      )}
    </>
  );
};
