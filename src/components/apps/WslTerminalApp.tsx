import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppID, OSTheme, SettingsState, VirtualFile, WALLPAPERS } from '../../types';
import {
  getSavedWorkerUrls,
  parseWorkerUrlList,
  resolveWeTalksApiBaseUrl,
} from '../../config/backend';
import {
  findVfsFile,
  getAllDirs,
  loadCustomDirs,
  loadVirtualFiles,
  normalizeDirName,
  saveCustomDirs,
  saveVirtualFiles,
  splitFolderAndFile,
  tokenizeArgs,
} from './terminalUtils';

export interface WslTerminalAppProps {
  settings: SettingsState;
  onUpdateSettings: (newSettings: SettingsState) => void;
  onLaunchApp: (appId: AppID) => void;
  onCloseWindow?: (appId: string) => void;
  onOpenFile?: (name: string, content: string) => void;
  onNotify?: (sender: string, text: string) => void;
  screenBrightness: number;
  onChangeScreenBrightness: (val: number) => void;
  isTaskbarHidden: boolean;
  onToggleTaskbarHidden: (hidden?: boolean) => void;
}

interface TerminalLine {
  id: number;
  kind: 'stdout' | 'prompt' | 'info' | 'success' | 'warn' | 'error' | 'accent';
  text: string;
  promptPrefix?: { userHost: string; cwdPath: string };
}

interface WeTalksProbeResult {
  label: string;
  url: string;
  ok: boolean;
  statusCode: number | null;
  latencyMs: number | null;
  primaryStorage?: string;
  tursoConnected?: boolean;
  hasD1?: boolean;
  hasKV?: boolean;
  imageRetentionDays?: number;
  error?: string;
}

const WSL_COMMANDS = [
  'help',
  'clear',
  'cls',
  'pwd',
  'cd',
  'ls',
  'dir',
  'mkdir',
  'touch',
  'cat',
  'echo',
  'rm',
  'uname',
  'lsb_release',
  'wsl',
  'neofetch',
  'whoami',
  'hostname',
  'date',
  'env',
  'history',
  'wetalk',
  'urlgen',
  'wifigen',
  'screen',
  'clip',
  'aboad',
  'open',
  'exit',
];

const PASSPHRASE_WORDS = [
  'amber', 'anchor', 'atlas', 'aurora', 'breeze', 'canyon', 'cedar', 'cinder',
  'cobalt', 'comet', 'coral', 'crest', 'crimson', 'cypress', 'delta', 'dune',
  'echo', 'emerald', 'falcon', 'fjord', 'flint', 'forest', 'frost', 'galaxy',
  'glacier', 'granite', 'harbor', 'horizon', 'indigo', 'island', 'ivory', 'jade',
  'jasper', 'kestrel', 'lagoon', 'lantern', 'larch', 'lumen', 'maple', 'meadow',
  'meteor', 'mist', 'monarch', 'nebula', 'noble', 'nova', 'oasis', 'obsidian',
  'olive', 'onyx', 'orbit', 'osprey', 'pacific', 'pebble', 'phoenix', 'pine',
  'planet', 'polar', 'prism', 'pulse', 'quartz', 'raven', 'redwood', 'ridge',
  'river', 'saffron', 'sierra', 'silver', 'solstice', 'spruce', 'summit', 'timber',
  'topaz', 'tundra', 'ubuntu', 'valley', 'velvet', 'vernal', 'vertex', 'willow',
  'winter', 'zenith', 'zephyr',
];

function secureRandomInt(maxExclusive: number): number {
  if (maxExclusive <= 1) return 0;
  const maxUint = 0xffffffff;
  const limit = maxUint - (maxUint % maxExclusive);
  const buf = new Uint32Array(1);
  while (true) {
    window.crypto.getRandomValues(buf);
    if (buf[0] < limit) {
      return buf[0] % maxExclusive;
    }
  }
}

function escapeWifiField(val: string): string {
  return val.replace(/([\\;,:"'])/g, '\\$1');
}

function formatWslPath(cwd: string): string {
  return cwd ? `/mnt/c/${cwd}` : '/mnt/c';
}

function resolveWslTargetToVfs(rawTarget: string): string {
  const trimmed = rawTarget.trim();
  if (!trimmed || trimmed === '~') return 'Documents';
  if (trimmed === '/' || trimmed === '/mnt/c' || trimmed === '/mnt/c/') return '';
  if (trimmed.startsWith('/mnt/c/')) return trimmed.slice('/mnt/c/'.length);
  if (trimmed.startsWith('~/')) return `Documents/${trimmed.slice(2)}`;
  return trimmed;
}

function normalizeUrlCandidate(raw: string): { valid: boolean; normalized: string; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { valid: false, normalized: '', error: 'URL を入力してください' };
  }
  const withScheme = /^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(trimmed)
    ? trimmed
    : `https://${trimmed.replace(/^\/+/, '')}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { valid: false, normalized: '', error: `未対応のプロトコルです: ${parsed.protocol}` };
    }
    return { valid: true, normalized: parsed.toString() };
  } catch {
    return { valid: false, normalized: '', error: '有効な URL 形式ではありません' };
  }
}

function generateWifiCredential(opts: {
  mode: 'chars' | 'phrase';
  length: number;
  words: number;
  upper: boolean;
  lower: boolean;
  digits: boolean;
  symbols: boolean;
  excludeAmbiguous: boolean;
}): { password: string; entropyBits: number } {
  if (opts.mode === 'phrase') {
    const count = Math.max(3, Math.min(8, opts.words));
    const picked: string[] = [];
    for (let i = 0; i < count; i++) {
      const w = PASSPHRASE_WORDS[secureRandomInt(PASSPHRASE_WORDS.length)];
      picked.push(w.charAt(0).toUpperCase() + w.slice(1));
    }
    const pinSuffix = String(10 + secureRandomInt(90));
    const password = `${picked.join('-')}-${pinSuffix}`;
    const entropyBits = Math.round(count * Math.log2(PASSPHRASE_WORDS.length) + Math.log2(90));
    return { password, entropyBits };
  }

  const len = Math.max(8, Math.min(63, opts.length));
  let upperPool = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let lowerPool = 'abcdefghijklmnopqrstuvwxyz';
  let digitPool = '0123456789';
  const symbolPool = '!@#$%^&*_-+=?';

  if (opts.excludeAmbiguous) {
    upperPool = upperPool.replace(/[IO]/g, '');
    lowerPool = lowerPool.replace(/[l]/g, '');
    digitPool = digitPool.replace(/[01]/g, '');
  }

  const activePools: string[] = [];
  if (opts.upper) activePools.push(upperPool);
  if (opts.lower) activePools.push(lowerPool);
  if (opts.digits) activePools.push(digitPool);
  if (opts.symbols) activePools.push(symbolPool);
  if (activePools.length === 0) activePools.push(lowerPool, digitPool);

  const combined = activePools.join('');
  const chars: string[] = [];

  for (const pool of activePools) {
    if (chars.length < len) {
      chars.push(pool[secureRandomInt(pool.length)]);
    }
  }
  while (chars.length < len) {
    chars.push(combined[secureRandomInt(combined.length)]);
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = secureRandomInt(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }

  const entropyBits = Math.round(len * Math.log2(combined.length));
  return { password: chars.join(''), entropyBits };
}

export const WslTerminalApp: React.FC<WslTerminalAppProps> = ({
  settings,
  onUpdateSettings,
  onLaunchApp,
  onCloseWindow,
  onOpenFile,
  onNotify,
  screenBrightness,
  onChangeScreenBrightness,
  isTaskbarHidden,
  onToggleTaskbarHidden,
}) => {
  const isJa = (settings.language || 'ja') === 'ja';
  const linuxUser = useMemo(() => {
    const clean = (settings.username || 'ubuntu').toLowerCase().replace(/[^a-z0-9_-]/g, '');
    return clean || 'ubuntu';
  }, [settings.username]);

  const [cwd, setCwd] = useState<string>('');
  const [inputValue, setInputValue] = useState<string>('');
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [lastClipboardTarget, setLastClipboardTarget] = useState<string>('');
  const [commandHistory, setCommandHistory] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('webos_wsl_cmd_history_v1');
      const parsed = saved ? JSON.parse(saved) : [];
      return Array.isArray(parsed) ? parsed.slice(-100) : [];
    } catch {
      return [];
    }
  });
  const [historyPointer, setHistoryPointer] = useState<number>(-1);

  const lineIdRef = useRef<number>(10);
  const nextLineId = () => {
    lineIdRef.current += 1;
    return lineIdRef.current;
  };

  const [lines, setLines] = useState<TerminalLine[]>(() => [
    { id: 1, kind: 'accent', text: 'Welcome to Ubuntu 24.04.1 LTS (GNU/Linux 6.6.36.3-microsoft-standard-WSL2 x86_64)' },
    { id: 2, kind: 'stdout', text: '' },
    { id: 3, kind: 'info', text: ' * WeTalks 接続確認 : wetalk [status | mode cloudflare|internal | set-url <URL> | test <URL> | open]' },
    { id: 4, kind: 'info', text: ' * URL 生成・起動    : urlgen <URL> [-p k=v] [-h hash] [--encode] [--copy] [--open] [--aboad]' },
    { id: 5, kind: 'info', text: ' * Wi-Fi パス生成    : wifigen [-l 8..63] [--phrase 4] [--ssid NAME] [--no-symbols] [--copy] [--save]' },
    { id: 6, kind: 'info', text: ' * 画面・テーマ調整  : screen [status | dark|light | brightness <N> | contrast <N> | night <N> | theme <OS> | wp <1..10>]' },
    { id: 7, kind: 'stdout', text: ' * その他            : help / neofetch / ls / cd / cat / clip / clear' },
    { id: 8, kind: 'stdout', text: '' },
  ]);

  const terminalEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    terminalEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [lines]);

  const appendLines = useCallback((items: Array<Omit<TerminalLine, 'id'>>) => {
    setLines((prev) => {
      const mapped = items.map((item) => ({ ...item, id: nextLineId() }));
      const next = [...prev, ...mapped];
      return next.length > 500 ? next.slice(-500) : next;
    });
  }, []);

  const writeClipboard = useCallback(async (value: string): Promise<boolean> => {
    if (!value) return false;
    try {
      await navigator.clipboard.writeText(value);
      return true;
    } catch {
      try {
        const el = document.createElement('textarea');
        el.value = value;
        el.style.position = 'fixed';
        el.style.opacity = '0';
        document.body.appendChild(el);
        el.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(el);
        return ok;
      } catch {
        return false;
      }
    }
  }, []);

  const probeSingleEndpoint = async (label: string, baseUrl: string): Promise<WeTalksProbeResult> => {
    const cleanBase = baseUrl.replace(/\/+$/, '');
    const targetUrl = cleanBase ? `${cleanBase}/api/wetalks/health` : '/api/wetalks/health';
    const started = performance.now();
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(targetUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal: controller.signal,
      });
      const latencyMs = Math.round(performance.now() - started);
      const text = await res.text();
      let data: Record<string, unknown> | null = null;
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
      if (!res.ok || !data || data.status !== 'ok') {
        const isHtml = /^\s*</.test(text);
        return {
          label,
          url: targetUrl,
          ok: false,
          statusCode: res.status,
          latencyMs,
          error: isHtml ? `HTTP ${res.status} (HTML応答 / Worker未デプロイ)` : `HTTP ${res.status}`,
        };
      }
      return {
        label,
        url: targetUrl,
        ok: true,
        statusCode: res.status,
        latencyMs,
        primaryStorage: typeof data.primaryStorage === 'string' ? data.primaryStorage : undefined,
        tursoConnected: typeof data.tursoConnected === 'boolean' ? data.tursoConnected : undefined,
        hasD1: typeof data.hasD1 === 'boolean' ? data.hasD1 : undefined,
        hasKV: typeof data.hasKV === 'boolean' ? data.hasKV : undefined,
        imageRetentionDays: typeof data.imageRetentionDays === 'number' ? data.imageRetentionDays : undefined,
      };
    } catch (err) {
      const latencyMs = Math.round(performance.now() - started);
      const isAbort = err instanceof Error && err.name === 'AbortError';
      return {
        label,
        url: targetUrl,
        ok: false,
        statusCode: null,
        latencyMs,
        error: isAbort ? 'タイムアウト (8秒)' : (err instanceof Error ? err.message : '接続エラー'),
      };
    } finally {
      window.clearTimeout(timer);
    }
  };

  const getWetalksMode = () => {
    try {
      return (
        localStorage.getItem('wetalks_backend_type_v2') ||
        localStorage.getItem('wetalks_backend_type') ||
        'cloudflare'
      );
    } catch {
      return 'cloudflare';
    }
  };

  const updateScreenSettings = useCallback((patch: Partial<SettingsState>) => {
    if (patch.screenBrightness !== undefined) {
      onChangeScreenBrightness(patch.screenBrightness);
    }
    onUpdateSettings({
      ...settings,
      ...patch,
    });
  }, [onChangeScreenBrightness, onUpdateSettings, settings]);

  const executeCommand = useCallback(async (rawLine: string) => {
    const trimmed = rawLine.trim();
    const promptSnapshot = {
      userHost: `${linuxUser}@ABORD-WSL`,
      cwdPath: formatWslPath(cwd),
    };

    if (!trimmed) {
      appendLines([{ kind: 'prompt', text: '', promptPrefix: promptSnapshot }]);
      return;
    }

    setCommandHistory((prev) => {
      const next = [...prev.filter((c) => c !== trimmed), trimmed].slice(-100);
      try {
        localStorage.setItem('webos_wsl_cmd_history_v1', JSON.stringify(next));
      } catch {}
      return next;
    });
    setHistoryPointer(-1);

    appendLines([{ kind: 'prompt', text: trimmed, promptPrefix: promptSnapshot }]);

    const tokens = tokenizeArgs(trimmed);
    if (tokens.length === 0) return;
    const cmd = tokens[0].toLowerCase();
    const args = tokens.slice(1);

    if (cmd === 'clear' || cmd === 'cls') {
      setLines([]);
      return;
    }

    if (cmd === 'help') {
      const topic = (args[0] || '').toLowerCase();
      if (topic === 'wetalk' || topic === 'wetalks') {
        appendLines([
          { kind: 'accent', text: 'wetalk — WeTalks 接続状況・バックエンド管理' },
          { kind: 'stdout', text: '  wetalk                      登録済み Worker と内蔵サーバーの疎通・遅延・DB状態を確認' },
          { kind: 'stdout', text: '  wetalk mode cloudflare      Cloudflare Worker モードに切替' },
          { kind: 'stdout', text: '  wetalk mode internal        内蔵サーバーモードに切替' },
          { kind: 'stdout', text: '  wetalk set-url <URL...>     Cloudflare Worker URL を設定して確認 (複数可)' },
          { kind: 'stdout', text: '  wetalk test <URL>           設定を変更せずに指定 URL をテスト' },
          { kind: 'stdout', text: '  wetalk open                 WeTalks アプリを開く' },
        ]);
        return;
      }
      if (topic === 'urlgen' || topic === 'url') {
        appendLines([
          { kind: 'accent', text: 'urlgen — URL 生成・クエリ付与・エンコード・起動' },
          { kind: 'stdout', text: '  urlgen <URL>                URL を正規化・検証して表示' },
          { kind: 'stdout', text: '  -p key=value / --param k=v  クエリパラメータを追加 (複数指定可)' },
          { kind: 'stdout', text: '  -h section / --hash sec     ハッシュフラグメント (#sec) を付与' },
          { kind: 'stdout', text: '  -e / --encode               URLエンコード結果も表示' },
          { kind: 'stdout', text: '  -d / --decode               エンコード済み URL をデコード' },
          { kind: 'stdout', text: '  -c / --copy                 生成した URL をクリップボードへコピー' },
          { kind: 'stdout', text: '  -o / --open                 生成した URL を WebOS ブラウザで開く' },
          { kind: 'stdout', text: '  -a / --aboad                Aboad アプリの接続先に設定して開く' },
          { kind: 'info', text: '  例: urlgen example.com/search -p q=ubuntu -p lang=ja --copy --open' },
        ]);
        return;
      }
      if (topic === 'wifigen' || topic === 'wifi') {
        appendLines([
          { kind: 'accent', text: 'wifigen — 暗号論的乱数 (Web Crypto) Wi-Fi パスワード生成' },
          { kind: 'stdout', text: '  wifigen                     16文字の強力な WPA2/WPA3 パスワードを生成' },
          { kind: 'stdout', text: '  -l <8..63> / --length <N>   パスワード文字数を指定' },
          { kind: 'stdout', text: '  -p [3..8] / --phrase [N]    覚えやすい単語パスフレーズを生成' },
          { kind: 'stdout', text: '  --ssid <NAME>               SSID を指定して WIFI:T:WPA;... 文字列を生成' },
          { kind: 'stdout', text: '  --no-upper / --no-lower / --no-digits / --no-symbols / --all-chars' },
          { kind: 'stdout', text: '  -c / --copy                 パスワードをクリップボードへコピー (--copy-uri でWIFI文字列)' },
          { kind: 'stdout', text: '  -s / --save                 Documents/wifi_<SSID>.txt へ保存' },
          { kind: 'info', text: '  例: wifigen -l 24 --ssid MyHome-5G --copy --save' },
        ]);
        return;
      }
      if (topic === 'screen') {
        appendLines([
          { kind: 'accent', text: 'screen — 画面・ディスプレイ・テーマのリアルタイム変更' },
          { kind: 'stdout', text: '  screen                      現在の画面設定と壁紙一覧を表示' },
          { kind: 'stdout', text: '  screen dark | light         ダーク / ライトモード切替' },
          { kind: 'stdout', text: '  screen brightness <35..130> 明るさ調整 (省略形: br)' },
          { kind: 'stdout', text: '  screen contrast <70..140>   コントラスト調整 (省略形: ct)' },
          { kind: 'stdout', text: '  screen saturate <50..150>   彩度調整 (省略形: sat)' },
          { kind: 'stdout', text: '  screen night <0..70>        夜間ライト / ブルーライトカット' },
          { kind: 'stdout', text: '  screen theme <名前>         ubuntu | abord2027 | macos | win7 | winvista | winxp' },
          { kind: 'stdout', text: '  screen wp <list|番号|URL>   壁紙一覧表示・変更 (wallpaper)' },
          { kind: 'stdout', text: '  screen dock show|hide|left|center|opacity <20..100>' },
          { kind: 'stdout', text: '  screen arrange              デスクトップアイコン整列' },
          { kind: 'stdout', text: '  screen reset                明るさ・色調設定を初期値へ戻す' },
        ]);
        return;
      }

      appendLines([
        { kind: 'accent', text: 'Ubuntu 24.04 WSL2 — コマンドリファレンス' },
        { kind: 'stdout', text: '  wetalk [status|mode|set-url|test|open]    WeTalks 接続監視・設定 (help wetalk)' },
        { kind: 'stdout', text: '  urlgen <URL> [-p k=v] [--copy] [--open]   URL 生成・エンコード・起動 (help urlgen)' },
        { kind: 'stdout', text: '  wifigen [-l N] [--phrase] [--ssid NAME]   Wi-Fi パスワード生成 (help wifigen)' },
        { kind: 'stdout', text: '  screen [dark|light|br|ct|sat|night|wp]    画面・テーマ調整 (help screen)' },
        { kind: 'stdout', text: '  clip                                      直前に生成した URL/鍵 をコピー' },
        { kind: 'stdout', text: '  ls / cd / pwd / mkdir / touch / cat / rm / echo' },
        { kind: 'stdout', text: '  uname [-a] / lsb_release / wsl / neofetch / whoami / date / env / history' },
        { kind: 'stdout', text: '  aboad [URL] / open <appId> / clear / exit' },
      ]);
      return;
    }

    if (cmd === 'clip' || cmd === 'copy') {
      if (!lastClipboardTarget) {
        appendLines([{ kind: 'warn', text: 'clip: 直前に生成された URL またはパスワードがありません。' }]);
        return;
      }
      const ok = await writeClipboard(lastClipboardTarget);
      appendLines([
        ok
          ? { kind: 'success', text: `クリップボードにコピーしました: ${lastClipboardTarget}` }
          : { kind: 'error', text: 'クリップボードへのコピーに失敗しました。' },
      ]);
      return;
    }

    if (cmd === 'pwd') {
      appendLines([{ kind: 'stdout', text: formatWslPath(cwd) }]);
      return;
    }

    if (cmd === 'whoami') {
      appendLines([{ kind: 'stdout', text: linuxUser }]);
      return;
    }

    if (cmd === 'hostname') {
      appendLines([{ kind: 'stdout', text: 'ABORD-WSL' }]);
      return;
    }

    if (cmd === 'date') {
      appendLines([{ kind: 'stdout', text: new Date().toString() }]);
      return;
    }

    if (cmd === 'history') {
      appendLines(
        commandHistory.map((item, idx) => ({
          kind: 'stdout' as const,
          text: `  ${String(idx + 1).padStart(3, ' ')}  ${item}`,
        }))
      );
      return;
    }

    if (cmd === 'env') {
      appendLines([
        { kind: 'stdout', text: `USER=${linuxUser}` },
        { kind: 'stdout', text: 'WSL_DISTRO_NAME=Ubuntu-24.04' },
        { kind: 'stdout', text: `PWD=${formatWslPath(cwd)}` },
        { kind: 'stdout', text: 'SHELL=/bin/bash' },
        { kind: 'stdout', text: `LANG=${isJa ? 'ja_JP.UTF-8' : 'en_US.UTF-8'}` },
        { kind: 'stdout', text: `ABORD_OS_THEME=${settings.osTheme || 'ubuntu'}` },
        { kind: 'stdout', text: `WETALKS_MODE=${getWetalksMode()}` },
        { kind: 'stdout', text: `WETALKS_API=${resolveWeTalksApiBaseUrl() || '(internal)'}` },
      ]);
      return;
    }

    if (cmd === 'uname') {
      if (args.includes('-a')) {
        appendLines([{ kind: 'stdout', text: 'Linux ABORD-WSL 6.6.36.3-microsoft-standard-WSL2 #1 SMP PREEMPT_DYNAMIC x86_64 GNU/Linux' }]);
      } else if (args.includes('-r')) {
        appendLines([{ kind: 'stdout', text: '6.6.36.3-microsoft-standard-WSL2' }]);
      } else {
        appendLines([{ kind: 'stdout', text: 'Linux' }]);
      }
      return;
    }

    if (cmd === 'lsb_release') {
      appendLines([
        { kind: 'stdout', text: 'Distributor ID:\tUbuntu' },
        { kind: 'stdout', text: 'Description:\tUbuntu 24.04.1 LTS' },
        { kind: 'stdout', text: 'Release:\t24.04' },
        { kind: 'stdout', text: 'Codename:\tnoble' },
      ]);
      return;
    }

    if (cmd === 'wsl') {
      if (args.includes('-l') || args.includes('--list')) {
        appendLines([
          { kind: 'stdout', text: '  NAME            STATE           VERSION' },
          { kind: 'success', text: '* Ubuntu-24.04    Running         2' },
        ]);
      } else {
        appendLines([
          { kind: 'stdout', text: '既定のディストリビューション: Ubuntu-24.04' },
          { kind: 'stdout', text: '既定のバージョン: 2' },
          { kind: 'stdout', text: `画面解像度: ${window.innerWidth}x${window.innerHeight} · テーマ=${settings.osTheme || 'ubuntu'}` },
        ]);
      }
      return;
    }

    if (cmd === 'neofetch') {
      const apiBase = resolveWeTalksApiBaseUrl() || 'internal';
      appendLines([
        { kind: 'accent', text: `            .-/+oossssoo+/-.               ${linuxUser}@ABORD-WSL` },
        { kind: 'accent', text: '        `:+ssssssssssssssssss+:`           -----------------' },
        { kind: 'accent', text: '      -+ssssssssssssssssssyyssss+-         OS: Ubuntu 24.04.1 LTS on WSL2' },
        { kind: 'accent', text: `    .ossssssssssssssssssdMMMNysssso.       Host: Abord WebOS (${settings.osTheme || 'ubuntu'})` },
        { kind: 'accent', text: '   /ssssssssssshdmmNNmmyNMMMMhssssss/      Kernel: 6.6.36.3-microsoft-standard-WSL2' },
        { kind: 'accent', text: `  +ssssssssshmydMMMMMMMNddddyssssssss+     Display: ${window.innerWidth}x${window.innerHeight} (Br:${screenBrightness}% Night:${settings.screenNightLight ?? 0}%)` },
        { kind: 'accent', text: ' /sssssssshNMMMyhhyyyyhmNMMMNhssssssss/    Shell: bash 5.2.21' },
        { kind: 'accent', text: ` .ssssssssdMMMNhsssssssssshNMMMdssssssss.  WeTalks: ${apiBase}` },
        { kind: 'accent', text: `  +sssshhhyNMMNysssssssssssyNMMMyssssss+   Theme: ${settings.isDarkTheme ? 'Dark' : 'Light'}` },
      ]);
      return;
    }

    if (cmd === 'cd') {
      const files = loadVirtualFiles();
      const dirs = getAllDirs(files);
      const mapped = resolveWslTargetToVfs(args[0] || '');
      const resolved = normalizeDirName(cwd, mapped, dirs);
      if (resolved === null) {
        appendLines([{ kind: 'error', text: `bash: cd: ${args[0]}: そのようなディレクトリはありません` }]);
      } else {
        setCwd(resolved);
      }
      return;
    }

    if (cmd === 'ls' || cmd === 'dir') {
      const files = loadVirtualFiles();
      const dirs = getAllDirs(files);
      const targetArg = args.find((a) => !a.startsWith('-'));
      let listDir = cwd;
      if (targetArg) {
        const resolved = normalizeDirName(cwd, resolveWslTargetToVfs(targetArg), dirs);
        if (resolved === null) {
          appendLines([{ kind: 'error', text: `ls: '${targetArg}' にアクセスできません: そのようなファイルやディレクトリはありません` }]);
          return;
        }
        listDir = resolved;
      }

      const subDirs = dirs.filter((d) => {
        if (!listDir) return !d.includes('/');
        return d.startsWith(`${listDir}/`) && !d.slice(listDir.length + 1).includes('/');
      });
      const filesHere = files.filter((f) => (f.path || '').toLowerCase() === listDir.toLowerCase());

      if (subDirs.length === 0 && filesHere.length === 0) {
        appendLines([{ kind: 'info', text: '(空のディレクトリ)' }]);
        return;
      }
      const out: Array<Omit<TerminalLine, 'id'>> = [];
      subDirs.forEach((d) => {
        const name = d.split('/').pop() || d;
        out.push({ kind: 'accent', text: `drwxr-xr-x  ${name}/` });
      });
      filesHere.forEach((f) => {
        out.push({ kind: 'stdout', text: `-rw-r--r--  ${String(f.content.length).padStart(6, ' ')}B  ${f.name}` });
      });
      appendLines(out);
      return;
    }

    if (cmd === 'mkdir') {
      const name = args[0];
      if (!name) {
        appendLines([{ kind: 'error', text: 'mkdir: ディレクトリ名を指定してください' }]);
        return;
      }
      const clean = name.replace(/^\/+|\/+$/g, '');
      const newDir = cwd ? `${cwd}/${clean}` : clean;
      const custom = loadCustomDirs();
      if (!custom.some((d) => d.toLowerCase() === newDir.toLowerCase())) {
        saveCustomDirs([...custom, newDir]);
      }
      appendLines([{ kind: 'success', text: `ディレクトリを作成しました: ${formatWslPath(newDir)}` }]);
      return;
    }

    if (cmd === 'touch') {
      const spec = args[0];
      if (!spec) {
        appendLines([{ kind: 'error', text: 'touch: ファイル名を指定してください' }]);
        return;
      }
      const { folder, name } = splitFolderAndFile(cwd, resolveWslTargetToVfs(spec));
      const files = loadVirtualFiles();
      if (!files.some((f) => f.path.toLowerCase() === folder.toLowerCase() && f.name.toLowerCase() === name.toLowerCase())) {
        saveVirtualFiles([
          ...files,
          { name, path: folder, content: '', type: 'txt', createdAt: new Date().toISOString() },
        ]);
      }
      appendLines([{ kind: 'success', text: `ファイルを作成しました: ${formatWslPath(`${folder}/${name}`)}` }]);
      return;
    }

    if (cmd === 'cat') {
      const spec = args[0];
      if (!spec) {
        appendLines([{ kind: 'error', text: 'cat: ファイル名を指定してください' }]);
        return;
      }
      const files = loadVirtualFiles();
      const found = findVfsFile(files, cwd, resolveWslTargetToVfs(spec));
      if (!found) {
        appendLines([{ kind: 'error', text: `cat: ${spec}: そのようなファイルはありません` }]);
        return;
      }
      appendLines((found.content || '').split('\n').map((line) => ({ kind: 'stdout' as const, text: line })));
      return;
    }

    if (cmd === 'rm') {
      const spec = args.find((a) => !a.startsWith('-'));
      if (!spec) {
        appendLines([{ kind: 'error', text: 'rm: ファイル名を指定してください' }]);
        return;
      }
      const files = loadVirtualFiles();
      const found = findVfsFile(files, cwd, resolveWslTargetToVfs(spec));
      if (!found) {
        appendLines([{ kind: 'error', text: `rm: '${spec}' を削除できません: ファイルがありません` }]);
        return;
      }
      saveVirtualFiles(files.filter((f) => !(f.path === found.path && f.name === found.name)));
      appendLines([{ kind: 'info', text: `削除しました: ${found.path}/${found.name}` }]);
      return;
    }

    if (cmd === 'echo') {
      const gtIdx = args.indexOf('>');
      if (gtIdx !== -1 && args[gtIdx + 1]) {
        const text = args.slice(0, gtIdx).join(' ');
        const spec = args[gtIdx + 1];
        const { folder, name } = splitFolderAndFile(cwd, resolveWslTargetToVfs(spec));
        const files = loadVirtualFiles();
        const existingIdx = files.findIndex((f) => f.path.toLowerCase() === folder.toLowerCase() && f.name.toLowerCase() === name.toLowerCase());
        const entry: VirtualFile = { name, path: folder, content: text, type: 'txt', createdAt: new Date().toISOString() };
        saveVirtualFiles(existingIdx >= 0 ? files.map((f, i) => (i === existingIdx ? entry : f)) : [...files, entry]);
        appendLines([{ kind: 'success', text: `書き込み完了: ${formatWslPath(`${folder}/${name}`)}` }]);
      } else {
        appendLines([{ kind: 'stdout', text: args.join(' ') }]);
      }
      return;
    }

    // ─── 1. WeTalks Live Status & Backend Commands ───
    if (cmd === 'wetalk' || cmd === 'wetalks') {
      const sub = (args[0] || 'status').toLowerCase();
      if (sub === 'open') {
        onLaunchApp('wetalks');
        appendLines([{ kind: 'success', text: 'WeTalks を開きました。' }]);
        return;
      }

      if (sub === 'mode') {
        const mode = (args[1] || '').toLowerCase();
        if (mode !== 'cloudflare' && mode !== 'internal') {
          appendLines([{ kind: 'error', text: '使い方: wetalk mode <cloudflare|internal>' }]);
          return;
        }
        try {
          localStorage.setItem('wetalks_backend_type_v2', mode);
          localStorage.setItem('wetalks_backend_type', mode);
        } catch {}
        appendLines([{ kind: 'success', text: `WeTalks 接続モードを '${mode}' に変更しました。` }]);
        return;
      }

      if (sub === 'set-url') {
        const rawUrls = args.slice(1).join(' ');
        const urls = parseWorkerUrlList(rawUrls);
        if (urls.length === 0) {
          appendLines([{ kind: 'error', text: 'wetalk set-url: 有効な Worker URL を指定してください。' }]);
          return;
        }
        const serialized = urls.join(', ');
        try {
          localStorage.setItem('wetalks_cloudflare_url', serialized);
          localStorage.setItem('wetalks_backend_type_v2', 'cloudflare');
          localStorage.setItem('wetalks_backend_type', 'cloudflare');
        } catch {}
        appendLines([{ kind: 'success', text: `Worker URL を保存しました -> ${serialized}` }]);
        // Fall through to live probe
      } else if (sub !== 'status' && sub !== 'test' && sub !== 'cloudflare' && sub !== 'internal') {
        appendLines([{ kind: 'error', text: `wetalk: 不明なサブコマンド '${sub}' ("help wetalk" を確認してください)` }]);
        return;
      }

      if (sub === 'cloudflare' || sub === 'internal') {
        try {
          localStorage.setItem('wetalks_backend_type_v2', sub);
          localStorage.setItem('wetalks_backend_type', sub);
        } catch {}
        appendLines([{ kind: 'info', text: `WeTalks 接続モードを '${sub}' に切り替えました。` }]);
      }

      setIsBusy(true);
      try {
        const testTargets = sub === 'test' && args[1]
          ? parseWorkerUrlList(args.slice(1).join(' ')).map((u, idx) => ({ label: `テスト対象 #${idx + 1}`, base: u }))
          : (() => {
              const savedList = getSavedWorkerUrls();
              const activeBase = resolveWeTalksApiBaseUrl();
              const candidates = Array.from(new Set([...(activeBase ? [activeBase] : []), ...savedList]));
              const items = candidates.map((base, idx) => ({
                label: base === activeBase ? 'Cloudflare Worker (優先)' : `Cloudflare Worker #${idx + 1}`,
                base,
              }));
              if (typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null') {
                items.push({ label: '内蔵サーバー (Origin)', base: window.location.origin });
              }
              return items;
            })();

        if (testTargets.length === 0) {
          appendLines([{ kind: 'error', text: 'wetalk: 有効なテスト対象 URL がありません。' }]);
          return;
        }

        appendLines([{ kind: 'info', text: `WeTalks ヘルスチェック実行中 (mode=${getWetalksMode()})...` }]);
        const results = await Promise.all(testTargets.map((t) => probeSingleEndpoint(t.label, t.base)));
        const linesOut: Array<Omit<TerminalLine, 'id'>> = [];
        for (const r of results) {
          if (r.ok) {
            linesOut.push({
              kind: 'success',
              text: `  [ONLINE  ${String(r.latencyMs ?? 0).padStart(4, ' ')}ms] ${r.label} -> ${r.url}`,
            });
            linesOut.push({
              kind: 'stdout',
              text: `                  HTTP ${r.statusCode} | storage=${r.primaryStorage || 'n/a'} | turso=${r.tursoConnected ? 'OK' : 'NO'} | d1=${r.hasD1 ? 'OK' : 'NO'} | kv=${r.hasKV ? 'OK' : 'NO'}`,
            });
          } else {
            linesOut.push({
              kind: 'error',
              text: `  [OFFLINE      ] ${r.label} -> ${r.url} (${r.error || '接続失敗'})`,
            });
          }
        }
        appendLines(linesOut);
      } finally {
        setIsBusy(false);
      }
      return;
    }

    // ─── 2. URL Generator Command ───
    if (cmd === 'urlgen' || cmd === 'url') {
      const nonFlags: string[] = [];
      const paramsList: Array<{ key: string; value: string }> = [];
      let hashFragment = '';
      let shouldOpen = false;
      let shouldAboad = false;
      let shouldEncode = false;
      let shouldDecode = false;
      let shouldCopy = false;

      for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if ((a === '-p' || a === '--param') && args[i + 1]) {
          const kv = args[++i];
          const eqIdx = kv.indexOf('=');
          if (eqIdx > 0) {
            paramsList.push({ key: kv.slice(0, eqIdx), value: kv.slice(eqIdx + 1) });
          } else {
            paramsList.push({ key: kv, value: '' });
          }
        } else if ((a === '-h' || a === '--hash') && args[i + 1]) {
          hashFragment = args[++i];
        } else if (a === '-o' || a === '--open') {
          shouldOpen = true;
        } else if (a === '-a' || a === '--aboad') {
          shouldAboad = true;
        } else if (a === '-e' || a === '--encode') {
          shouldEncode = true;
        } else if (a === '-d' || a === '--decode') {
          shouldDecode = true;
        } else if (a === '-c' || a === '--copy') {
          shouldCopy = true;
        } else {
          nonFlags.push(a);
        }
      }

      const rawTarget = nonFlags.join(' ').trim();
      if (!rawTarget) {
        appendLines([{ kind: 'error', text: '使い方: urlgen <URL> [-p key=val] [-h hash] [--encode] [--copy] [--open] [--aboad]' }]);
        return;
      }

      if (shouldDecode) {
        try {
          const decoded = decodeURIComponent(rawTarget);
          setLastClipboardTarget(decoded);
          const out: Array<Omit<TerminalLine, 'id'>> = [{ kind: 'success', text: `Decoded: ${decoded}` }];
          if (shouldCopy && (await writeClipboard(decoded))) {
            out.push({ kind: 'info', text: '-> クリップボードにコピーしました' });
          }
          appendLines(out);
        } catch {
          appendLines([{ kind: 'error', text: 'urlgen: URL デコードに失敗しました。' }]);
        }
        return;
      }

      const checked = normalizeUrlCandidate(rawTarget);
      if (!checked.valid) {
        appendLines([{ kind: 'error', text: `urlgen: ${checked.error}` }]);
        return;
      }

      const parsed = new URL(checked.normalized);
      for (const p of paramsList) {
        parsed.searchParams.set(p.key, p.value);
      }
      if (hashFragment) {
        parsed.hash = hashFragment.replace(/^#/, '');
      }
      const finalUrl = parsed.toString();
      setLastClipboardTarget(finalUrl);

      const out: Array<Omit<TerminalLine, 'id'>> = [
        { kind: 'accent', text: `[URL Generated] ${finalUrl}` },
      ];
      if (shouldEncode) {
        out.push({ kind: 'stdout', text: `  Encoded : ${encodeURIComponent(finalUrl)}` });
      }
      if (shouldCopy) {
        const copied = await writeClipboard(finalUrl);
        out.push({ kind: copied ? 'success' : 'warn', text: copied ? '  Copied  : クリップボードへコピー済み' : '  Copy    : コピー不可 ("clip" を再試行できます)' });
      } else {
        out.push({ kind: 'info', text: '  Hint    : "clip" でコピー / "--open" でブラウザ起動 / "--aboad" でAboad適用' });
      }

      if (shouldAboad) {
        try {
          localStorage.setItem('aboad_git_url', finalUrl);
          window.dispatchEvent(new Event('aboad_url_updated'));
        } catch {}
        onLaunchApp('aboad');
        out.push({ kind: 'success', text: '  Aboad   : 接続先を更新し起動しました' });
      } else if (shouldOpen) {
        try {
          localStorage.setItem('webos_browser_pending_url', finalUrl);
        } catch {}
        onLaunchApp('browser');
        window.setTimeout(() => {
          window.dispatchEvent(new CustomEvent('webos_browser_open_url', { detail: { url: finalUrl } }));
        }, 60);
        out.push({ kind: 'success', text: '  Browser : WebOS ブラウザで開きました' });
      }

      appendLines(out);
      return;
    }

    // ─── 3. Wi-Fi Password Generator Command ───
    if (cmd === 'wifigen' || cmd === 'wifi') {
      let mode: 'chars' | 'phrase' = 'chars';
      let length = 16;
      let words = 4;
      let upper = true;
      let lower = true;
      let digits = true;
      let symbols = true;
      let excludeAmbiguous = true;
      let ssid = 'Abord-Home-5G';
      let saveFile = false;
      let copyPass = false;
      let copyUri = false;

      for (let i = 0; i < args.length; i++) {
        const a = args[i];
        if ((a === '-l' || a === '--length') && args[i + 1]) {
          length = Math.max(8, Math.min(63, Number(args[++i]) || 16));
        } else if (a === '-p' || a === '--phrase') {
          mode = 'phrase';
          const maybeNum = args[i + 1];
          if (maybeNum && /^\d+$/.test(maybeNum)) {
            words = Math.max(3, Math.min(8, Number(args[++i])));
          }
        } else if (a === '--no-upper') {
          upper = false;
        } else if (a === '--no-lower') {
          lower = false;
        } else if (a === '--no-digits') {
          digits = false;
        } else if (a === '--no-symbols') {
          symbols = false;
        } else if (a === '--all-chars') {
          excludeAmbiguous = false;
        } else if (a === '--ssid' && args[i + 1]) {
          ssid = args[++i];
        } else if (a === '-s' || a === '--save') {
          saveFile = true;
        } else if (a === '-c' || a === '--copy') {
          copyPass = true;
        } else if (a === '--copy-uri') {
          copyUri = true;
        }
      }

      const { password, entropyBits } = generateWifiCredential({
        mode,
        length,
        words,
        upper,
        lower,
        digits,
        symbols,
        excludeAmbiguous,
      });

      const uri = `WIFI:T:WPA;S:${escapeWifiField(ssid)};P:${escapeWifiField(password)};;`;
      setLastClipboardTarget(copyUri ? uri : password);

      const strength =
        entropyBits >= 96 ? '非常に強力' : entropyBits >= 72 ? '強力' : entropyBits >= 52 ? '標準' : 'やや弱い';

      const out: Array<Omit<TerminalLine, 'id'>> = [
        { kind: 'accent', text: `[Wi-Fi Key Generated] SSID=${ssid} · ${password.length}文字 · ${entropyBits} bits (${strength})` },
        { kind: 'success', text: `  Password : ${password}` },
        { kind: 'stdout', text: `  Payload  : ${uri}` },
      ];

      if (copyPass || copyUri) {
        const copied = await writeClipboard(copyUri ? uri : password);
        out.push({
          kind: copied ? 'info' : 'warn',
          text: copied ? `  Copied   : ${copyUri ? 'WIFI文字列' : 'パスワード'}をクリップボードへコピー済み` : '  Copy     : コピー不可 ("clip" を再試行できます)',
        });
      } else {
        out.push({ kind: 'info', text: '  Hint     : "clip" でパスワードコピー / "--save" で Documents に保存' });
      }

      if (saveFile) {
        const cleanSsid = ssid.replace(/[^a-zA-Z0-9_-]/g, '_') || 'Abord-WiFi';
        const fileName = `wifi_${cleanSsid}.txt`;
        const content = [
          `SSID: ${ssid}`,
          `Password: ${password}`,
          `Security: WPA2/WPA3-PSK`,
          `Payload: ${uri}`,
          `Generated: ${new Date().toLocaleString('ja-JP')}`,
        ].join('\n');
        const files = loadVirtualFiles();
        const idx = files.findIndex((f) => f.path === 'Documents' && f.name.toLowerCase() === fileName.toLowerCase());
        const entry: VirtualFile = { name: fileName, path: 'Documents', content, type: 'txt', createdAt: new Date().toISOString() };
        saveVirtualFiles(idx >= 0 ? files.map((f, i) => (i === idx ? entry : f)) : [...files, entry]);
        out.push({ kind: 'success', text: `  Saved    : /mnt/c/Documents/${fileName}` });
        onNotify?.('Ubuntu WSL', `Wi-Fi設定を Documents/${fileName} に保存しました`);
      }

      appendLines(out);
      return;
    }

    // ─── 4. Screen & Display Controller Command ───
    if (cmd === 'screen') {
      const sub = (args[0] || 'status').toLowerCase();

      if (sub === 'status') {
        const currentWpIdx = WALLPAPERS.findIndex((w) => w.url === settings.wallpaper);
        appendLines([
          { kind: 'accent', text: '[Display & Shell Status]' },
          { kind: 'stdout', text: `  Theme      : ${settings.isDarkTheme ? 'Dark' : 'Light'} (${settings.osTheme || 'ubuntu'})` },
          { kind: 'stdout', text: `  Brightness : ${screenBrightness}%   Contrast: ${settings.screenContrast ?? 100}%   Saturation: ${settings.screenSaturate ?? 100}%   NightLight: ${settings.screenNightLight ?? 0}%` },
          { kind: 'stdout', text: `  Dock/Bar   : ${isTaskbarHidden ? 'Hidden' : 'Visible'} (align=${settings.taskbarAlignment}, opacity=${settings.taskbarOpacity ?? 85}%)` },
          { kind: 'stdout', text: `  Wallpaper  : ${currentWpIdx >= 0 ? `[${currentWpIdx + 1}] ${WALLPAPERS[currentWpIdx].name}` : settings.wallpaper}` },
          { kind: 'info', text: '  ("screen wp list" で壁紙番号一覧 / "help screen" で全サブコマンド表示)' },
        ]);
        return;
      }
      if (sub === 'dark') {
        updateScreenSettings({ isDarkTheme: true });
        appendLines([{ kind: 'success', text: '画面モードをダークに変更しました。' }]);
        return;
      }
      if (sub === 'light') {
        updateScreenSettings({ isDarkTheme: false });
        appendLines([{ kind: 'success', text: '画面モードをライトに変更しました。' }]);
        return;
      }
      if ((sub === 'brightness' || sub === 'br') && args[1]) {
        const val = Math.max(35, Math.min(130, Number(args[1]) || 100));
        updateScreenSettings({ screenBrightness: val });
        appendLines([{ kind: 'success', text: `明るさを ${val}% に変更しました。` }]);
        return;
      }
      if ((sub === 'contrast' || sub === 'ct') && args[1]) {
        const val = Math.max(70, Math.min(140, Number(args[1]) || 100));
        updateScreenSettings({ screenContrast: val });
        appendLines([{ kind: 'success', text: `コントラストを ${val}% に変更しました。` }]);
        return;
      }
      if ((sub === 'saturate' || sub === 'saturation' || sub === 'sat') && args[1]) {
        const val = Math.max(50, Math.min(150, Number(args[1]) || 100));
        updateScreenSettings({ screenSaturate: val });
        appendLines([{ kind: 'success', text: `彩度を ${val}% に変更しました。` }]);
        return;
      }
      if ((sub === 'night' || sub === 'nightlight') && args[1]) {
        const val = Math.max(0, Math.min(70, Number(args[1]) || 0));
        updateScreenSettings({ screenNightLight: val });
        appendLines([{ kind: 'success', text: `夜間ライト (ブルーライト軽減) を ${val}% に変更しました。` }]);
        return;
      }
      if (sub === 'theme' && args[1]) {
        const allowed: OSTheme[] = ['ubuntu', 'abord2027', 'macos', 'win7', 'winvista', 'winxp'];
        const target = args[1].toLowerCase() as OSTheme;
        if (!allowed.includes(target)) {
          appendLines([{ kind: 'error', text: `利用可能テーマ: ${allowed.join(', ')}` }]);
          return;
        }
        updateScreenSettings({ osTheme: target });
        appendLines([{ kind: 'success', text: `OS シェルテーマを '${target}' に変更しました。` }]);
        return;
      }
      if (sub === 'dock' && args[1]) {
        const action = args[1].toLowerCase();
        if (action === 'hide') {
          onToggleTaskbarHidden(true);
          appendLines([{ kind: 'success', text: 'ドック / タスクバーを非表示にしました。' }]);
          return;
        }
        if (action === 'show') {
          onToggleTaskbarHidden(false);
          appendLines([{ kind: 'success', text: 'ドック / タスクバーを表示しました。' }]);
          return;
        }
        if (action === 'left' || action === 'center') {
          updateScreenSettings({ taskbarAlignment: action });
          appendLines([{ kind: 'success', text: `タスクバー配置を '${action}' に変更しました。` }]);
          return;
        }
        if (action === 'opacity' && args[2]) {
          const op = Math.max(20, Math.min(100, Number(args[2]) || 85));
          updateScreenSettings({ taskbarOpacity: op });
          appendLines([{ kind: 'success', text: `タスクバー透明度を ${op}% に変更しました。` }]);
          return;
        }
        appendLines([{ kind: 'error', text: '使い方: screen dock <show|hide|left|center|opacity 20..100>' }]);
        return;
      }
      if (sub === 'wallpaper' || sub === 'wp') {
        const target = args.slice(1).join(' ').trim();
        if (!target || target.toLowerCase() === 'list') {
          appendLines([
            { kind: 'accent', text: '[壁紙一覧]' },
            ...WALLPAPERS.map((w, idx) => ({
              kind: (w.url === settings.wallpaper ? 'success' : 'stdout') as 'success' | 'stdout',
              text: `  ${String(idx + 1).padStart(2, ' ')}. ${w.name}${w.url === settings.wallpaper ? ' (使用中)' : ''}`,
            })),
            { kind: 'info', text: '  変更例: screen wp 3  または  screen wp https://...' },
          ]);
          return;
        }
        const idx = Number(target);
        const matched = Number.isInteger(idx) && idx >= 1 && idx <= WALLPAPERS.length
          ? WALLPAPERS[idx - 1]
          : WALLPAPERS.find((w) => w.id.toLowerCase().includes(target.toLowerCase()) || w.name.toLowerCase().includes(target.toLowerCase()));
        if (matched) {
          updateScreenSettings({ wallpaper: matched.url });
          appendLines([{ kind: 'success', text: `壁紙を変更しました: ${matched.name}` }]);
        } else if (/^https?:\/\//i.test(target)) {
          updateScreenSettings({ wallpaper: target });
          appendLines([{ kind: 'success', text: `カスタム壁紙を設定しました: ${target}` }]);
        } else {
          appendLines([{ kind: 'error', text: `壁紙が見つかりません。"screen wp list" で一覧を確認できます。` }]);
        }
        return;
      }
      if (sub === 'arrange') {
        window.dispatchEvent(new Event('webos_arrange_desktop_icons'));
        appendLines([{ kind: 'success', text: 'デスクトップアイコンを整列しました。' }]);
        return;
      }
      if (sub === 'settings') {
        onLaunchApp('settings');
        appendLines([{ kind: 'success', text: '設定アプリを開きました。' }]);
        return;
      }
      if (sub === 'reset') {
        onChangeScreenBrightness(100);
        onUpdateSettings({
          ...settings,
          screenBrightness: 100,
          screenContrast: 100,
          screenSaturate: 100,
          screenNightLight: 0,
        });
        appendLines([{ kind: 'success', text: '画面キャリブレーションを初期値 (Brightness:100 Contrast:100 Sat:100 Night:0) に戻しました。' }]);
        return;
      }
      appendLines([{ kind: 'error', text: 'screen: 不明な指定です。"help screen" で使い方を確認してください。' }]);
      return;
    }

    if (cmd === 'aboad') {
      if (args[0]) {
        const checked = normalizeUrlCandidate(args[0]);
        if (!checked.valid) {
          appendLines([{ kind: 'error', text: `aboad: ${checked.error}` }]);
          return;
        }
        try {
          localStorage.setItem('aboad_git_url', checked.normalized);
          window.dispatchEvent(new Event('aboad_url_updated'));
        } catch {}
        onLaunchApp('aboad');
        appendLines([{ kind: 'success', text: `Aboad の接続先を変更して開きました: ${checked.normalized}` }]);
      } else {
        onLaunchApp('aboad');
        appendLines([{ kind: 'success', text: 'Aboad を開きました。' }]);
      }
      return;
    }

    if (cmd === 'open') {
      const target = (args[0] || '').toLowerCase();
      if (!target) {
        appendLines([{ kind: 'error', text: 'open: アプリIDを指定してください (例: open wetalks, open browser, open settings)' }]);
        return;
      }
      if (target.endsWith('.txt') || target.endsWith('.md')) {
        const files = loadVirtualFiles();
        const found = findVfsFile(files, cwd, resolveWslTargetToVfs(target));
        if (found && onOpenFile) {
          onOpenFile(found.name, found.content);
          appendLines([{ kind: 'success', text: `ファイルを開きました: ${found.name}` }]);
          return;
        }
      }
      onLaunchApp(target as AppID);
      appendLines([{ kind: 'success', text: `起動中: ${target}` }]);
      return;
    }

    if (cmd === 'exit') {
      onCloseWindow?.('wsl');
      return;
    }

    appendLines([
      { kind: 'error', text: `bash: ${tokens[0]}: コマンドが見つかりません。"help" でコマンド一覧を表示します。` },
    ]);
  }, [
    appendLines,
    commandHistory,
    cwd,
    isJa,
    isTaskbarHidden,
    lastClipboardTarget,
    linuxUser,
    onChangeScreenBrightness,
    onCloseWindow,
    onLaunchApp,
    onNotify,
    onOpenFile,
    onToggleTaskbarHidden,
    onUpdateSettings,
    screenBrightness,
    settings,
    updateScreenSettings,
    writeClipboard,
  ]);

  const handleTerminalKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (isBusy) return;
      const value = inputValue;
      setInputValue('');
      void executeCommand(value);
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (commandHistory.length === 0) return;
      const nextPtr = historyPointer === -1 ? commandHistory.length - 1 : Math.max(0, historyPointer - 1);
      setHistoryPointer(nextPtr);
      setInputValue(commandHistory[nextPtr] || '');
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (historyPointer === -1) return;
      const nextPtr = historyPointer + 1;
      if (nextPtr >= commandHistory.length) {
        setHistoryPointer(-1);
        setInputValue('');
      } else {
        setHistoryPointer(nextPtr);
        setInputValue(commandHistory[nextPtr] || '');
      }
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const raw = inputValue;
      const parts = raw.split(/\s+/);
      if (parts.length <= 1) {
        const prefix = (parts[0] || '').toLowerCase();
        const match = WSL_COMMANDS.find((c) => c.startsWith(prefix));
        if (match) setInputValue(`${match} `);
        return;
      }
      const head = parts[0].toLowerCase();
      const tail = parts[parts.length - 1].toLowerCase();
      let candidates: string[] = [];
      if (head === 'screen' && parts.length === 2) {
        candidates = ['status', 'dark', 'light', 'brightness', 'contrast', 'saturate', 'night', 'theme', 'wallpaper', 'dock', 'arrange', 'settings', 'reset'];
      } else if ((head === 'wetalk' || head === 'wetalks') && parts.length === 2) {
        candidates = ['status', 'mode', 'set-url', 'test', 'open'];
      } else if (head === 'cat' || head === 'rm' || head === 'cd' || head === 'ls') {
        const files = loadVirtualFiles();
        const dirs = getAllDirs(files);
        candidates = [
          ...dirs.map((d) => d.split('/').pop() || d),
          ...files.filter((f) => (f.path || '').toLowerCase() === cwd.toLowerCase()).map((f) => f.name),
        ];
      }
      const matched = candidates.find((c) => c.toLowerCase().startsWith(tail));
      if (matched) {
        parts[parts.length - 1] = matched;
        setInputValue(`${parts.join(' ')} `);
      }
      return;
    }
    if (e.ctrlKey && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      setLines([]);
      return;
    }
    if (e.ctrlKey && e.key.toLowerCase() === 'c') {
      e.preventDefault();
      appendLines([
        {
          kind: 'prompt',
          text: `${inputValue}^C`,
          promptPrefix: { userHost: `${linuxUser}@ABORD-WSL`, cwdPath: formatWslPath(cwd) },
        },
      ]);
      setInputValue('');
    }
  };

  return (
    <div
      onClick={() => inputRef.current?.focus()}
      className="w-full h-full bg-[#24091C] text-zinc-100 font-mono text-[13px] leading-relaxed overflow-y-auto px-4 py-3.5 cursor-text select-text custom-scrollbar"
    >
      {lines.map((line) => {
        if (line.kind === 'prompt' && line.promptPrefix) {
          return (
            <div key={line.id} className="whitespace-pre-wrap break-all">
              <span className="text-[#8AE234] font-semibold">{line.promptPrefix.userHost}</span>
              <span className="text-zinc-300">:</span>
              <span className="text-[#729FCF] font-semibold">{line.promptPrefix.cwdPath}</span>
              <span className="text-zinc-300">$ </span>
              <span className="text-zinc-100">{line.text}</span>
            </div>
          );
        }
        const colorClass =
          line.kind === 'error'
            ? 'text-rose-400'
            : line.kind === 'success'
              ? 'text-emerald-300'
              : line.kind === 'warn'
                ? 'text-amber-300'
                : line.kind === 'accent'
                  ? 'text-[#ff8f5e]'
                  : line.kind === 'info'
                    ? 'text-sky-300'
                    : 'text-zinc-100';
        return (
          <div key={line.id} className={`whitespace-pre-wrap break-all ${colorClass}`}>
            {line.text || '\u00A0'}
          </div>
        );
      })}

      {/* Active Prompt */}
      <div className="flex items-center flex-wrap mt-0.5">
        <span className="text-[#8AE234] font-semibold shrink-0">{linuxUser}@ABORD-WSL</span>
        <span className="text-zinc-300 shrink-0">:</span>
        <span className="text-[#729FCF] font-semibold shrink-0">{formatWslPath(cwd)}</span>
        <span className="text-zinc-300 mr-1.5 shrink-0">$</span>
        <input
          ref={inputRef}
          type="text"
          value={inputValue}
          onChange={(e) => setInputValue(e.target.value)}
          onKeyDown={handleTerminalKeyDown}
          placeholder={isBusy ? '実行中...' : 'help でコマンド一覧を表示'}
          aria-label="Ubuntu WSL command prompt"
          autoFocus
          spellCheck={false}
          autoComplete="off"
          className="flex-1 min-w-[160px] bg-transparent border-none outline-none text-zinc-100 placeholder-zinc-500/80 font-mono text-[13px]"
        />
      </div>
      <div ref={terminalEndRef} />
    </div>
  );
};
