import { useRef, useState } from 'react';
import type { CoverImage } from '../../lib/videoExport';
import type { TrackState } from '../../lib/transport';
import type { ExportOptions, Project, VideoExportOptions, VideoStyle } from '../../types';
import type { VideoExportApi } from './useVideoExport';

const STYLE_LABEL: Record<VideoStyle, string> = {
  waves: 'Waveform',
  spectrum: 'Spectrogram',
  cqt: 'Note spectrum',
  scope: 'Vectorscope',
  stemgrid: 'Stem grid',
  cover: 'Cover art',
};

/** Honest render-time hints, measured on the demo track (90 s) on a typical
 *  laptop. showspectrum's scrolling redraw dominates its render, not x264. */
const ESTIMATE: Record<VideoStyle, [string, string]> = {
  waves: ['~25 s', '~1½ min'],
  spectrum: ['~2 min', '~6 min'],
  cqt: ['~20 s', '~1¼ min'],
  scope: ['~20 s', '~1 min'],
  stemgrid: ['~20 s', '~1¼ min'],
  cover: ['~25 s', '~1¼ min'],
};

/** Downscale + re-encode a user image on a canvas before it reaches the wasm
 *  decoder: bounds zoompan memory, applies EXIF rotation, and normalizes
 *  exotic JPEG variants. */
async function prepareCoverImage(file: File): Promise<CoverImage> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.9));
  if (!blob) throw new Error('could not read that image');
  return { bytes: new Uint8Array(await blob.arrayBuffer()), ext: 'jpg' };
}

interface Props {
  project: Project;
  stems: TrackState[];
  audioOptions: ExportOptions;
  options: VideoExportOptions;
  onChange: (next: VideoExportOptions) => void;
  video: VideoExportApi;
  /** True while an audio export runs — the single wasm engine is busy. */
  audioBusy: boolean;
}

/** Render the current mix as an MP4 music video, entirely in the browser.
 *  Styles map to FFmpeg visualization filter graphs (see lib/videoFilters). */
export function VideoExportPanel({
  project,
  stems,
  audioOptions,
  options,
  onChange,
  video,
  audioBusy,
}: Props) {
  const set = (patch: Partial<VideoExportOptions>) => onChange({ ...options, ...patch });
  const [cover, setCover] = useState<{ image: CoverImage; name: string } | null>(null);
  const [coverError, setCoverError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const gridable = stems.length >= 2 && stems.length <= 4;
  const styles = (Object.keys(STYLE_LABEL) as VideoStyle[]).filter(
    (s) => s !== 'stemgrid' || gridable,
  );
  const estimate = ESTIMATE[options.style][options.resolution === '640x360' ? 0 : 1];

  const pickCover = async (file: File | undefined) => {
    setCoverError(null);
    if (!file) return;
    try {
      setCover({ image: await prepareCoverImage(file), name: file.name });
    } catch (e) {
      setCover(null);
      setCoverError(e instanceof Error ? e.message : 'could not read that image');
    }
  };

  return (
    <div className="card export-options" role="region" aria-label="Video export">
      <div className="export-option-row">
        <span className="export-option-label">Style</span>
        <div className="format-toggle video-style-toggle" role="group" aria-label="Video style">
          {styles.map((s) => (
            <button
              key={s}
              className={options.style === s ? 'active' : ''}
              onClick={() => set({ style: s })}
            >
              {STYLE_LABEL[s]}
            </button>
          ))}
        </div>
      </div>

      <div className="export-option-row">
        <span className="export-option-label">Size</span>
        <div className="format-toggle" role="group" aria-label="Video resolution">
          <button
            className={options.resolution === '640x360' ? 'active' : ''}
            onClick={() => set({ resolution: '640x360' })}
          >
            360p
          </button>
          <button
            className={options.resolution === '1280x720' ? 'active' : ''}
            onClick={() => set({ resolution: '1280x720' })}
          >
            720p HD
          </button>
        </div>
      </div>

      <div className="export-option-row">
        <label className="export-option-label" htmlFor="video-title">
          Title
        </label>
        <input
          id="video-title"
          className="video-title-input"
          type="text"
          maxLength={60}
          placeholder={project.title}
          value={options.title}
          onChange={(e) => set({ title: e.target.value })}
        />
      </div>

      {options.style === 'cover' && (
        <div className="export-option-row">
          <span className="export-option-label">Backdrop</span>
          <span className="export-option-control">
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg"
              style={{ display: 'none' }}
              onChange={(e) => void pickCover(e.target.files?.[0])}
            />
            <button className="btn" onClick={() => fileRef.current?.click()}>
              {cover ? cover.name : 'Choose image…'}
            </button>
            {cover && (
              <button
                className="btn"
                onClick={() => {
                  setCover(null);
                  if (fileRef.current) fileRef.current.value = '';
                }}
                aria-label="Remove cover image"
              >
                ✕
              </button>
            )}
            {!cover && <span className="faint">none → animated gradient</span>}
            {coverError && <span className="faint">{coverError}</span>}
          </span>
        </div>
      )}

      <div className="export-option-row video-render-row">
        {video.busy ? (
          <button className="btn" onClick={video.cancel}>
            Cancel render
          </button>
        ) : (
          <button
            className="btn btn-primary"
            disabled={audioBusy}
            onClick={() =>
              void video.exportVideo(
                project,
                stems,
                audioOptions,
                options,
                options.style === 'cover' ? cover?.image : null,
              )
            }
            title="Render an MP4 of the current mix with FFmpeg, in your browser"
          >
            Render video
          </button>
        )}
        <span className="faint">
          MP4 · H.264 · rendered in your browser by FFmpeg — takes {estimate}, keep the tab open
        </span>
      </div>

      <div className="faint export-option-note">
        The soundtrack is your current mix: gains, mutes, loudness, fades, tempo and pitch all
        apply.
      </div>
    </div>
  );
}
