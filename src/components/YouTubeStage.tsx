import { useEffect, useImperativeHandle, useRef, forwardRef } from 'react';

export interface YouTubePlayerHandle {
  play: () => void;
  pause: () => void;
  seekTo: (sec: number) => void;
  getCurrentTime: () => number | null;
  isPlaying: () => boolean;
}

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  getCurrentTime: () => number;
  getPlayerState: () => number;
  destroy: () => void;
  setVolume: (vol: number) => void;
}

interface YTNamespace {
  Player: new (
    el: HTMLElement | string,
    config: {
      videoId: string;
      width?: string | number;
      height?: string | number;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (e: { target: YTPlayerInstance }) => void;
        onStateChange?: (e: { data: number }) => void;
        onError?: (e: { data: number }) => void;
      };
    }
  ) => YTPlayerInstance;
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<void> | null = null;

function loadYouTubeApi(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.YT && window.YT.Player) return Promise.resolve();
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise<void>((resolve) => {
    const prevCallback = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prevCallback?.();
      resolve();
    };
    const existing = document.querySelector('script[src="https://www.youtube.com/iframe_api"]');
    if (!existing) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      document.head.appendChild(script);
    }
  });
  return ytApiPromise;
}

interface YouTubeStageProps {
  videoId: string;
  onReady: () => void;
  onStateChange: (state: number) => void;
  onError: (code: number) => void;
}

export const YouTubeStage = forwardRef<YouTubePlayerHandle, YouTubeStageProps>(
  function YouTubeStage({ videoId, onReady, onStateChange, onError }, ref) {
    const mountRef = useRef<HTMLDivElement>(null);
    const playerRef = useRef<YTPlayerInstance | null>(null);
    const stateRef = useRef<number>(-1);
    const onReadyRef = useRef(onReady);
    const onStateRef = useRef(onStateChange);
    const onErrorRef = useRef(onError);

    onReadyRef.current = onReady;
    onStateRef.current = onStateChange;
    onErrorRef.current = onError;

    useImperativeHandle(ref, () => ({
      play: () => {
        try {
          playerRef.current?.playVideo();
        } catch {
          // ignore before ready
        }
      },
      pause: () => {
        try {
          playerRef.current?.pauseVideo();
        } catch {
          // ignore
        }
      },
      seekTo: (sec: number) => {
        try {
          playerRef.current?.seekTo(sec, true);
        } catch {
          // ignore
        }
      },
      getCurrentTime: () => {
        try {
          if (!playerRef.current) return null;
          const t = playerRef.current.getCurrentTime();
          return Number.isFinite(t) ? t : null;
        } catch {
          return null;
        }
      },
      isPlaying: () => stateRef.current === 1,
    }));

    useEffect(() => {
      let cancelled = false;
      const el = mountRef.current;
      if (!el) return;

      loadYouTubeApi().then(() => {
        if (cancelled || !window.YT || !mountRef.current) return;
        const container = document.createElement('div');
        mountRef.current.innerHTML = '';
        mountRef.current.appendChild(container);

        playerRef.current = new window.YT.Player(container, {
          videoId,
          width: '100%',
          height: '100%',
          playerVars: {
            autoplay: 0,
            controls: 0,
            disablekb: 1,
            fs: 0,
            modestbranding: 1,
            playsinline: 1,
            rel: 0,
            origin: window.location.origin,
          },
          events: {
            onReady: (e) => {
              if (cancelled) return;
              e.target.setVolume(100);
              onReadyRef.current();
            },
            onStateChange: (e) => {
              if (cancelled) return;
              stateRef.current = e.data;
              onStateRef.current(e.data);
            },
            onError: (e) => {
              if (cancelled) return;
              onErrorRef.current(e.data);
            },
          },
        });
      });

      return () => {
        cancelled = true;
        try {
          playerRef.current?.destroy();
        } catch {
          // ignore teardown errors
        }
        playerRef.current = null;
      };
    }, [videoId]);

    return (
      <div className="relative w-full h-full overflow-hidden bg-black pointer-events-none">
        <div
          ref={mountRef}
          className="absolute inset-0 w-full h-full opacity-55 scale-[1.08]"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-[#0B0C10]/30 via-[#0B0C10]/65 to-[#0B0C10]" />
      </div>
    );
  }
);
