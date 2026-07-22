import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ErrorPanel } from './ErrorPanel';

describe('ErrorPanel', () => {
  it('renders message, reason, and next action from a structured detail', () => {
    render(
      <ErrorPanel
        detail={{
          message: 'Import failed',
          reason: 'Unsupported codec',
          nextAction: 'Try a WAV file',
          details: 'ffprobe: invalid data',
        }}
      />,
    );
    expect(screen.getByText('Import failed')).toBeInTheDocument();
    expect(screen.getByText(/Unsupported codec/)).toBeInTheDocument();
    expect(screen.getByText(/Try a WAV file/)).toBeInTheDocument();
  });

  it('accepts a plain string detail', () => {
    render(<ErrorPanel detail="Something broke" />);
    expect(screen.getByText('Something broke')).toBeInTheDocument();
  });

  it('copies technical details to the clipboard', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    render(<ErrorPanel detail={{ message: 'm', reason: null, nextAction: null, details: 'trace' }} />);
    fireEvent.click(screen.getByText('Copy details'));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('m'));
  });

  it('calls onDismiss when dismissed', () => {
    const onDismiss = vi.fn();
    render(<ErrorPanel detail="x" onDismiss={onDismiss} />);
    fireEvent.click(screen.getByText('Dismiss'));
    expect(onDismiss).toHaveBeenCalled();
  });
});
