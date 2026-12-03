import React, {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class RootErrorBoundary extends React.Component<{children: React.ReactNode}, ErrorBoundaryState> {
  declare props: {children: React.ReactNode};
  state: ErrorBoundaryState = {hasError: false, message: ''};

  constructor(props: {children: React.ReactNode}) {
    super(props);
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : String(error || 'Unknown error'),
    };
  }

  componentDidCatch(error: unknown) {
    console.error('Root render error:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="w-screen h-screen bg-[#2c001e] text-white flex flex-col items-center justify-center p-6 text-center select-none">
          <div className="max-w-md w-full rounded-2xl bg-black/40 border border-white/15 p-6 space-y-4">
            <h1 className="text-lg font-semibold">表示エラーが発生しました</h1>
            <p className="text-xs text-white/75 break-words">{this.state.message}</p>
            <div className="flex gap-2 justify-center">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 rounded-lg bg-[#E95420] text-white text-xs font-semibold cursor-pointer"
              >
                再読み込み
              </button>
              <button
                type="button"
                onClick={() => {
                  try {
                    localStorage.removeItem('webos_settings_v3');
                    localStorage.removeItem('webos_desktop_items_v2');
                    localStorage.removeItem('webos_pinned_apps');
                    localStorage.removeItem('abord_start_tile_order_v2');
                  } catch {}
                  window.location.reload();
                }}
                className="px-4 py-2 rounded-lg bg-white/15 text-white text-xs font-semibold cursor-pointer"
              >
                設定を初期化して再起動
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RootErrorBoundary>
      <App />
    </RootErrorBoundary>
  </StrictMode>,
);
