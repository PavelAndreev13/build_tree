import * as React from 'react';

interface State {
  error: Error | null;
}

export class ErrorBoundary extends React.Component<Props, State> {
  static displayName = 'ErrorBoundary';
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error) {
    const reporter = require('./reporter');
    reporter.send(error);
  }

  render() {
    const { error } = this.state;
    if (error) return <Fallback error={error} />;
    return <>{this.props.children}</>;
  }
}

export function Fallback({ error }: { error: Error }) {
  return <p role="alert">{error.message}</p>;
}

export const identity = <T,>(value: T): T => value;

export { ErrorBoundary as Boundary };
