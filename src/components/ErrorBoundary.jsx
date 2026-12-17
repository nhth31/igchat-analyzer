import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { translate } from '../utils/i18n.js';

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error('ErrorBoundary caught an error:', error, errorInfo);
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null });
    this.props.onReset?.();
  };

  render() {
    if (this.state.hasError) {
      if (typeof this.props.fallback === 'function') {
        return this.props.fallback({ error: this.state.error, reset: this.handleReset });
      }
      const lang = this.props.language || globalThis.document?.documentElement?.getAttribute('lang') || 'vi';
      return (
        <div className="error-boundary-fallback" role="alert">
          <AlertTriangle size={24} aria-hidden="true" />
          <div className="error-boundary-content">
            <h3>{translate(lang, 'errorBoundary.title')}</h3>
            <p>{this.state.error?.message || translate(lang, 'errorBoundary.defaultMessage')}</p>
          </div>
          <button type="button" onClick={this.handleReset} className="error-boundary-button">
            <RotateCcw size={14} aria-hidden="true" /> {translate(lang, 'errorBoundary.retry')}
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

