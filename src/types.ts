import ubuntuYaruWallpaper from './assets/images/ubuntu_yaru_wallpaper_1796046862752.jpg';

export type AppID =
  | 'browser'
  | 'notepad'
  | 'calculator'
  | 'paint'
  | 'files'
  | 'terminal'
  | 'excel'
  | 'settings'
  | 'word'
  | 'powerpoint'
  | 'recycle'
  | 'minecraft'
  | 'videoeditor'
  | 'dotsandboxes'
  | 'blokus'
  | 'wetalks'
  | 'nmap'
  | 'flightsim'
  | 'chameleon'
  | 'noobstore'
  | 'sprout'
  | 'vscode'
  | 'aboad'
  | 'racing'
  | 'floppybird'
  | 'geoguessr'
  | 'wsl'
  | string;

export interface VirtualDesktop {
  id: string;
  name: string;
  wallpaper?: string;
}

export interface WindowInstance {
  id: AppID;
  title: string;
  icon: string; // Icon name or SVG identifier
  isOpen: boolean;
  isMinimized: boolean;
  isMaximized: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  prevX: number;
  prevY: number;
  prevWidth: number;
  prevHeight: number;
  zIndex: number;
  minWidth?: number;
  minHeight?: number;
  desktopId?: string; // ID of the virtual desktop this window belongs to
}

export interface VirtualFile {
  name: string;
  path: string; // e.g. "Desktop", "Documents", "Pictures"
  content: string;
  type: 'txt' | 'sheet' | 'image';
  createdAt: string;
}

export type OSTheme = 'ubuntu' | 'abord2027' | 'winxp' | 'winvista' | 'win7' | 'macos';

export interface SettingsState {
  wallpaper: string;
  isDarkTheme: boolean; // Toggles light/dark taskbar & start menu
  isToggleTaskbarWithQ: boolean; // Toggle taskbar visibility with Q key
  taskbarAlignment: 'left' | 'center'; // Taskbar layout alignment
  taskbarBaseColor?: 'dark' | 'navy' | 'slate' | 'purple' | 'red' | 'emerald' | 'clear' | string; // Base color for taskbar & start menu
  taskbarOpacity?: number; // Translucency/Opacity (0 to 100)
  language: 'ja' | 'en'; // System language setting
  timezone: string; // Timezone string (e.g. Asia/Tokyo, UTC, America/New_York)
  region: string; // Region setting (e.g. Japan, United States)
  osTheme?: OSTheme; // Desktop layout & theme pack choice (default: ubuntu)
  username: string; // System user account name
  usePassword: boolean; // Enable or disable login password
  password: string; // System account password
  wallpaperImageHeight?: 'low' | 'medium' | 'high'; // Height setting for image/wallpaper preview cards
  defaultDocFormat?: 'txt' | 'docx' | 'md'; // Preferred document saving format
  defaultSheetFormat?: 'csv' | 'xlsx'; // Preferred spreadsheet format
  autoSaveFiles?: boolean; // Enable automatic background file saving
  showWeatherWidget?: boolean; // Show weather widget on Abord 10 Start Menu
  showClockWidget?: boolean; // Show clock & calendar widget
  showQuickNotesWidget?: boolean; // Show quick sticky note widget
  weatherCity?: string; // City for weather widget (Tokyo, Osaka, Nagoya, Fukuoka, Sapporo, New York, London, Paris)
  clockWidgetType?: 'digital' | 'analog'; // Type of clock widget display ('digital' or 'analog')
  showDesktopWeatherWidget?: boolean; // Show weather widget on Desktop
  showDesktopClockWidget?: boolean; // Show clock & calendar widget on Desktop
  showDesktopNotesWidget?: boolean; // Show sticky notes widget on Desktop
  desktopWidgetPositions?: Record<string, { x: number; y: number }>; // Saved desktop coordinates for widgets
  fullscreenImage?: string; // Image for fullscreen display when C key is pressed
  screenBrightness?: number; // Screen brightness percentage (35 to 130)
  screenContrast?: number; // Screen contrast percentage (70 to 140)
  screenSaturate?: number; // Screen saturation percentage (50 to 150)
  screenNightLight?: number; // Warm blue-light filter percentage (0 to 70)
}

export interface DesktopIconDef {
  id: AppID;
  title: string;
  icon: string;
  type: 'app' | 'file';
  fileName?: string; // If this opens a specific file
}

export interface DesktopItem {
  id: string;
  appId?: AppID;
  title: string;
  icon: string;
  type: 'app' | 'file' | 'recycle' | 'folder';
  x: number;
  y: number;
  fileName?: string;
  folderId?: string;
  isDeleted?: boolean;
}

export const UBUNTU_YARU_FALLBACK_SVG = `data:image/svg+xml;utf8,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#2c001e"/><stop offset="48%" stop-color="#5e2750"/><stop offset="82%" stop-color="#77216f"/><stop offset="100%" stop-color="#e95420"/></linearGradient><radialGradient id="glow1" cx="72%" cy="38%" r="55%"><stop offset="0%" stop-color="#e95420" stop-opacity="0.55"/><stop offset="55%" stop-color="#772953" stop-opacity="0.22"/><stop offset="100%" stop-color="#2c001e" stop-opacity="0"/></radialGradient><radialGradient id="glow2" cx="25%" cy="75%" r="50%"><stop offset="0%" stop-color="#924d8b" stop-opacity="0.45"/><stop offset="100%" stop-color="#2c001e" stop-opacity="0"/></radialGradient></defs><rect width="1920" height="1080" fill="url(#bg)"/><rect width="1920" height="1080" fill="url(#glow1)"/><rect width="1920" height="1080" fill="url(#glow2)"/><path d="M-100 840 C 320 560, 740 940, 1220 560 C 1540 300, 1780 420, 2060 180 L 2060 1160 L -100 1160 Z" fill="#1d0014" fill-opacity="0.34"/><path d="M-120 960 C 420 680, 920 1040, 1480 620 C 1720 440, 1860 490, 2060 360 L 2060 1160 L -120 1160 Z" fill="#e95420" fill-opacity="0.14"/></svg>`
).replace(/\(/g, '%28').replace(/\)/g, '%29')}`;

export const WALLPAPERS = [
  {
    id: 'ubuntu-yaru',
    name: 'Ubuntu Yaru (デフォルト)',
    url: ubuntuYaruWallpaper,
  },
  {
    id: 'bloom',
    name: 'Abord Hero',
    url: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=1200&q=80',
  },
  {
    id: 'dark-aura',
    name: 'ダーク オーラ (Dark Aura)',
    url: 'https://images.unsplash.com/photo-1604871000636-074fa5117945?w=1200&q=80',
  },
  {
    id: 'sunset-glow',
    name: 'サンセット グロウ (Sunset Glow)',
    url: 'https://images.unsplash.com/photo-1557683316-973673baf926?w=1200&q=80',
  },
  {
    id: 'mountain-view',
    name: 'アルプス山脈 (Mountain Alps)',
    url: 'https://images.unsplash.com/photo-1464822759023-fed622ff2c3b?w=1200&q=80',
  },
  {
    id: 'tokyo-night',
    name: '東京の夜景 (Tokyo Nightscape)',
    url: 'https://images.unsplash.com/photo-1503899036084-c55cdd92da26?w=1200&q=80',
  },
  {
    id: 'minimal-gradient',
    name: 'ミニマルグラデーション (Minimal Soft)',
    url: 'https://images.unsplash.com/photo-1579546929518-9e396f3cc809?w=1200&q=80',
  },
  {
    id: 'winxp-bliss',
    name: 'Windows XP Bliss (緑の丘)',
    url: 'https://images.unsplash.com/photo-1500382017468-9049fed747ef?w=1200&q=80',
  },
  {
    id: 'winvista-aurora',
    name: 'Windows Vista Aurora (オーロラ)',
    url: 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=1200&q=80',
  },
  {
    id: 'win7-harmony',
    name: 'Windows 7 Harmony (ハーモニーブルー)',
    url: 'https://images.unsplash.com/photo-1534447677768-be436bb09401?w=1200&q=80',
  },
];
