import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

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
      return (
        <div className="error-boundary-fallback" role="alert">
          <AlertTriangle size={24} aria-hidden="true" />
          <div className="error-boundary-content">
            <h3>Đã xảy ra sự cố hiển thị</h3>
            <p>{this.state.error?.message || 'Không thể mở cửa sổ xem tin nhắn.'}</p>
          </div>
          <button type="button" onClick={this.handleReset} className="error-boundary-button">
            <RotateCcw size={14} aria-hidden="true" /> Đóng và thử lại
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

