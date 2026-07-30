export type SeparationMode = 'two_stem' | 'four_stem';

export type ProjectStatus =
  | 'imported'
  | 'queued'
  | 'running'
  | 'complete'
  | 'failed'
  | 'cancelled'
  | 'interrupted';

export interface Health {
  status: string;
  demucsAvailable: boolean;
  ffmpegAvailable: boolean;
  ffmpegVersion: string | null;
  ready: boolean;
}

export interface StemInfo {
  type: string;
  path: string;
  durationSeconds: number | null;
}

export interface Project {
  id: string;
  title: string;
  sourceFilename: string;
  sourcePath: string;
  createdAt: string;
  updatedAt: string;
  status: ProjectStatus;
  separationMode: SeparationMode | null;
  durationSeconds: number | null;
  sampleRate: number | null;
  channels: number | null;
  sizeBytes: number | null;
  format: string | null;
  stems: StemInfo[];
  error: string | null;
}

export interface ProjectSummary {
  id: string;
  title: string;
  sourceFilename: string;
  createdAt: string;
  updatedAt: string;
  status: ProjectStatus;
  separationMode: SeparationMode | null;
  durationSeconds: number | null;
  directorySizeBytes: number | null;
}

export type JobStatus = 'queued' | 'running' | 'complete' | 'failed' | 'cancelled';

export type JobStage =
  | 'preparing'
  | 'loading_model'
  | 'separating'
  | 'writing'
  | 'complete'
  | 'failed'
  | 'cancelled';

export interface JobResponse {
  id: string;
  projectId: string;
  type: string;
  status: JobStatus;
  stage: JobStage;
  message: string;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  error: string | null;
  mode: SeparationMode | null;
}

export type ExportFormat = 'wav' | 'mp3' | 'flac' | 'ogg' | 'm4a';

export type QualityPreset = 'standard' | 'high' | 'max';

/** Encoding/post-processing knobs. Quality applies to every export; the
 *  loudness/fade fields shape the mix export only. */
export interface ExportOptions {
  quality: QualityPreset;
  loudnessNormalize: boolean;
  loudnessTargetLufs: number;
  fadeInSeconds: number;
  fadeOutSeconds: number;
  /** Speed factor with pitch preserved (1 = unchanged). */
  tempo: number;
  /** Pitch shift with duration preserved (0 = unchanged). */
  pitchSemitones: number;
}

export const DEFAULT_EXPORT_OPTIONS: ExportOptions = {
  quality: 'standard',
  loudnessNormalize: false,
  loudnessTargetLufs: -14,
  fadeInSeconds: 0,
  fadeOutSeconds: 0,
  tempo: 1,
  pitchSemitones: 0,
};

export interface UserSettings {
  defaultSeparationMode: SeparationMode;
  defaultExportFormat: ExportFormat;
  copySourceIntoProject: boolean;
  maxConcurrentJobs: number;
}

export interface SettingsInfo extends UserSettings {
  projectStorageDirectory: string;
  dataDirectory: string;
}

export interface TrackMixSpec {
  gain: number;
  muted: boolean;
}

export interface TrackLoudness {
  integratedLufs: number;
  loudnessRange: number;
  truePeakDb: number;
}

/** ffmpeg-computed per-track analysis; nullable fields degrade gracefully. */
export interface TrackAnalysis {
  version: number;
  bpm: number | null;
  bpmConfidence: number;
  loudness: TrackLoudness | null;
  key: string | null;
}

/** In-browser video export (demo only — the backend has no video routes).
 *  The first six are FFmpeg filter graphs; the last four are generative
 *  canvas sketches driven by the analysis in lib/audioFeatures. */
export type VideoStyle =
  | 'waves'
  | 'spectrum'
  | 'cqt'
  | 'scope'
  | 'stemgrid'
  | 'cover'
  | 'bloom'
  | 'flow'
  | 'terrain'
  | 'orbit';

export type VideoResolution = '640x360' | '1280x720';

export interface VideoExportOptions {
  style: VideoStyle;
  resolution: VideoResolution;
  /** Title drawn onto the video; drawtext-escaped by the filter builder. */
  title: string;
}

export const DEFAULT_VIDEO_OPTIONS: VideoExportOptions = {
  style: 'waves',
  resolution: '640x360',
  title: '',
};

export interface ExportResponse {
  exportId: string;
  filename: string;
  sizeBytes: number;
  format: string;
  downloadUrl: string;
}

export interface ApiErrorDetail {
  message: string;
  reason: string | null;
  nextAction: string | null;
  details: string | null;
}
