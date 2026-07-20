import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Health, Project } from '../../types';
import { ImportView } from './ImportView';

vi.mock('../../lib/api', async () => {
  const actual = await vi.importActual<typeof import('../../lib/api')>('../../lib/api');
  return { ...actual, api: { importProject: vi.fn(), deleteProject: vi.fn() } };
});

import { api } from '../../lib/api';

const READY: Health = {
  status: 'ok',
  demucsAvailable: true,
  ffmpegAvailable: true,
  ffmpegVersion: 'x',
  ready: true,
};

const PROJECT: Project = {
  id: 'p1',
  title: 'My Song',
  sourceFilename: 'My Song.mp3',
  sourcePath: 'source/original.mp3',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  status: 'imported',
  separationMode: null,
  durationSeconds: 200,
  sampleRate: 44100,
  channels: 2,
  sizeBytes: 5_000_000,
  format: 'mp3',
  stems: [],
  error: null,
};

async function importAFile() {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  const file = new File(['x'], 'My Song.mp3', { type: 'audio/mpeg' });
  fireEvent.change(input, { target: { files: [file] } });
  await screen.findByText('My Song');
}

describe('ImportView', () => {
  beforeEach(() => {
    vi.mocked(api.importProject).mockResolvedValue(PROJECT);
  });

  it('shows metadata summary after import', async () => {
    render(<ImportView health={READY} onStart={vi.fn()} />);
    await importAFile();
    expect(screen.getByText('3:20')).toBeInTheDocument(); // duration
    expect(screen.getByText('44100 Hz')).toBeInTheDocument();
  });

  it('defaults to four-stem and starts with the selected mode', async () => {
    const onStart = vi.fn();
    render(<ImportView health={READY} onStart={onStart} />);
    await importAFile();

    fireEvent.click(screen.getByText('Start splitting'));
    expect(onStart).toHaveBeenCalledWith(PROJECT, 'four_stem');
  });

  it('switches to two-stem when selected', async () => {
    const onStart = vi.fn();
    render(<ImportView health={READY} onStart={onStart} />);
    await importAFile();

    fireEvent.click(screen.getByText('Vocals + Instrumental'));
    fireEvent.click(screen.getByText('Start splitting'));
    expect(onStart).toHaveBeenCalledWith(PROJECT, 'two_stem');
  });

  it('disables Start when dependencies are not ready', async () => {
    render(
      <ImportView health={{ ...READY, ffmpegAvailable: false, ready: false }} onStart={vi.fn()} />,
    );
    await importAFile();
    await waitFor(() =>
      expect(screen.getByText('Start splitting')).toBeDisabled(),
    );
  });
});
