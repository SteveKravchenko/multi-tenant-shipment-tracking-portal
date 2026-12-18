import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { StatusBadge } from './StatusBadge';

describe('StatusBadge', () => {
  it('shows the status and a running-late flag', () => {
    render(<StatusBadge status="IN_TRANSIT" isLate />);
    expect(screen.getByText('In transit')).toBeInTheDocument();
    expect(screen.getByText('Running late')).toBeInTheDocument();
  });

  it('does not call a delivered load late', () => {
    render(<StatusBadge status="DELIVERED" isLate />);
    expect(screen.queryByText('Running late')).not.toBeInTheDocument();
  });
});
