'use client';

import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
  resetKey?: string | number;
  onGoHome: () => void;
  onResetWorkspace: () => void | Promise<void>;
}

interface ErrorBoundaryState {
  error: Error | null;
  resetting: boolean;
}

export default class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null, resetting: false };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return {
      error: error instanceof Error ? error : new Error(typeof error === 'string' ? error : 'The view could not be rendered.'),
      resetting: false,
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('HarvestGate view error', error, info);
  }

  componentDidUpdate(previous: ErrorBoundaryProps) {
    if (previous.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null, resetting: false });
    }
  }

  private handleGoHome = () => {
    this.setState({ error: null, resetting: false });
    this.props.onGoHome();
  };

  private handleResetWorkspace = async () => {
    this.setState({ resetting: true });
    try {
      await this.props.onResetWorkspace();
    } catch {
      // The reload below is the final recovery path.
    } finally {
      this.setState({ error: null, resetting: false });
    }
  };

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="card state-box state-error" role="alert">
        <strong>This view hit an unexpected error</strong>
        <p>{this.state.error.message || 'The view could not be rendered.'}</p>
        <div className="settings-actions">
          <button
            className="button primary"
            onClick={() => void this.handleResetWorkspace()}
            disabled={this.state.resetting}
          >
            {this.state.resetting ? 'Resetting…' : 'Reset workspace'}
          </button>
          <button className="ghost" onClick={this.handleGoHome}>Go home</button>
        </div>
        <p className="helper">Reset workspace clears saved browser state and reloads the standard harvest calendar.</p>
      </div>
    );
  }
}
