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

export interface ApiErrorDetail {
  message: string;
  reason: string | null;
  nextAction: string | null;
  details: string | null;
}
