import React from 'react';
import {
  Loader2,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Volume2,
  X,
} from 'lucide-react';
import { AiGuidedCommentaryResponse, AiTourCameraAction } from '../types/geo';
import { getPublicModeLabel } from '../engine/localVoiceCommentary';

interface GuidedVoiceHudProps {
  isLoading: boolean;
  error: string | null;
  tour: AiGuidedCommentaryResponse | null;
  currentStepIndex: number;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onPrevStep: () => void;
  onNextStep: () => void;
  onSelectStep: (index: number) => void;
  onReplay: () => void;
  onRetry: () => void;
  onClose: () => void;
}

const ACTION_LABELS: Record<AiTourCameraAction, string> = {
  overview: 'Genel Bakış',
  zoom_in: 'Yakınlaştır & İşaretle',
  orbit_inspect: '360° Döndür & Göster',
  zoom_out: 'Uzaklaş & Özetle',
};

export const GuidedVoiceHud: React.FC<GuidedVoiceHudProps> = ({
  isLoading,
  error,
  tour,
  currentStepIndex,
  isPlaying,
  onTogglePlay,
  onPrevStep,
  onNextStep,
  onSelectStep,
  onReplay,
  onRetry,
  onClose,
}) => {
  if (!isLoading && !error && !tour) return null;

  const activeStep = tour?.steps[currentStepIndex] ?? null;

  return (
    <aside
      aria-label="Sesli AI Yorum Paneli"
      className="w-full md:w-72 lg:w-80 shrink-0 border-b md:border-b-0 md:border-r border-slate-800/90 bg-[#0b0e17] text-slate-100 flex flex-col max-h-[38vh] md:max-h-none overflow-hidden z-20"
    >
      {isLoading && (
        <div className="flex items-center justify-between gap-2.5 px-4 py-3.5 border-b border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <Loader2 className="w-4 h-4 text-amber-400 animate-spin shrink-0" />
            <p className="text-xs font-semibold tracking-wide text-amber-300 truncate">
              SESLİ YORUM HAZIRLANIYOR
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            title="İptal Et"
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {!isLoading && error && (
        <div className="p-4 space-y-3 border-l-4 border-rose-500">
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs font-semibold text-rose-300">Sesli AI Yorumu Başlatılamadı</p>
            <button
              type="button"
              onClick={onClose}
              title="Kapat"
              className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="text-xs text-rose-200/90 leading-relaxed">{error}</p>
          <button
            type="button"
            onClick={onRetry}
            className="w-full py-2 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-xs font-semibold text-rose-200 cursor-pointer"
          >
            Tekrar Dene
          </button>
        </div>
      )}

      {!isLoading && !error && tour && activeStep && (
        <div className="flex-1 flex flex-col min-h-0">
          {/* Panel Header */}
          <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-slate-800">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`flex items-center justify-center w-6 h-6 rounded-lg shrink-0 ${
                  isPlaying
                    ? 'bg-amber-400/20 text-amber-300 border border-amber-400/50'
                    : 'bg-slate-800 text-slate-400 border border-slate-700'
                }`}
              >
                <Volume2 className={`w-3.5 h-3.5 ${isPlaying ? 'animate-pulse' : ''}`} />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <p className="text-xs font-semibold text-amber-300 truncate">Sesli AI Yorumu</p>
                  {tour.engineSource === 'local' && (
                    <span className="text-[9px] font-mono px-1 py-0.2 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shrink-0">
                      Kotasız
                    </span>
                  )}
                </div>
                <p className="text-[10px] font-mono text-slate-400 truncate">
                  Adım {currentStepIndex + 1}/{tour.steps.length} ·{' '}
                  {ACTION_LABELS[activeStep.cameraAction]} · Ses: {tour.voiceName}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              title="Yorumu Kapat"
              className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-900/60 text-slate-300 hover:text-rose-200 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Audio Transport Controls */}
          <div className="flex items-center gap-1.5 px-3.5 py-2.5 border-b border-slate-800/80 bg-[#07090e]/60">
            <button
              type="button"
              onClick={onPrevStep}
              disabled={currentStepIndex === 0}
              title="Önceki Adım"
              className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 cursor-pointer"
            >
              <SkipBack className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onTogglePlay}
              title={isPlaying ? 'Duraklat' : 'Devam Et'}
              className="flex-1 py-1.5 px-3 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {isPlaying ? (
                <>
                  <Pause className="w-3.5 h-3.5 fill-current" />
                  <span>Duraklat</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Oynat</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onNextStep}
              disabled={currentStepIndex >= tour.steps.length - 1}
              title="Sonraki Adım"
              className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 cursor-pointer"
            >
              <SkipForward className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onReplay}
              title="Baştan Oynat"
              className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Active Step Headline & Live Narration */}
          <div className="p-3.5 space-y-2 border-b border-slate-800/80">
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-xs font-semibold text-slate-100 leading-snug">
                {activeStep.headline}
              </h3>
              <div className="flex items-center gap-1 shrink-0">
                {activeStep.recommendedFilter && activeStep.recommendedFilter !== 'Nothing' && (
                  <span className="font-mono text-[9px] px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-300 border border-violet-500/30">
                    {getPublicModeLabel(activeStep.recommendedFilter)}
                  </span>
                )}
                {activeStep.targetDepthM !== null && (
                  <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                    {activeStep.targetDepthM.toFixed(1)} m
                  </span>
                )}
              </div>
            </div>
            <p className="text-xs leading-relaxed text-slate-200 bg-[#07090e] border border-slate-800 rounded-lg p-2.5 max-h-40 overflow-y-auto">
              {activeStep.narration}
            </p>
          </div>

          {/* Clickable Step List */}
          <div className="flex-1 overflow-y-auto p-2.5 space-y-1">
            {tour.steps.map((st, idx) => {
              const active = idx === currentStepIndex;
              return (
                <button
                  key={`${st.anomalyId ?? st.cameraAction}_${idx}`}
                  type="button"
                  onClick={() => onSelectStep(idx)}
                  className={`w-full text-left px-2.5 py-2 rounded-lg border transition-colors cursor-pointer ${
                    active
                      ? 'bg-amber-400/15 border-amber-400/60 text-amber-200'
                      : 'bg-slate-800/40 border-transparent hover:bg-slate-800/80 text-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-semibold">
                    <span className="truncate">
                      {idx + 1}. {st.headline}
                    </span>
                    {st.targetDepthM !== null && (
                      <span className="font-mono text-[10px] text-cyan-300 shrink-0">
                        {st.targetDepthM.toFixed(1)}m
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </aside>
  );
};
