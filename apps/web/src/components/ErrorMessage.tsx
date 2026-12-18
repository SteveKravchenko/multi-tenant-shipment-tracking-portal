import { ApiError } from '../lib/api';

export function ErrorMessage({ error }: { error: unknown }) {
  if (!error) return null;
  const message =
    error instanceof ApiError ? error.message : 'Something went wrong. Please try again.';
  return (
    <p className="error" role="alert">
      {message}
    </p>
  );
}
