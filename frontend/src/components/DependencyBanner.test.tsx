import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Health } from '../types';
import { DependencyBanner } from './DependencyBanner';

const base: Health = {
  status: 'ok',
  demucsAvailable: true,
  ffmpegAvailable: true,
  ffmpegVersion: 'ffmpeg 7.0',
  ready: true,
};

describe('DependencyBanner', () => {
  it('renders nothing when ready', () => {
    const { container } = render(<DependencyBanner health={base} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('warns and lists missing FFmpeg', () => {
    render(<DependencyBanner health={{ ...base, ffmpegAvailable: false, ready: false }} />);
    expect(screen.getByText(/tools are missing/i)).toBeInTheDocument();
    expect(screen.getByText('brew install ffmpeg')).toBeInTheDocument();
  });

  it('warns and lists missing Demucs', () => {
    render(<DependencyBanner health={{ ...base, demucsAvailable: false, ready: false }} />);
    expect(screen.getByText('make install')).toBeInTheDocument();
  });
});
