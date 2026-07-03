// Analytics tracking utility
class AnalyticsTracker {
  constructor() {
    this.sessionId = this.getSessionId();
    this.initialized = false;
  }

  getSessionId() {
    let sessionId = sessionStorage.getItem('analytics_session_id');
    if (!sessionId) {
      sessionId = 'sess_' + Math.random().toString(36).substr(2, 20) + '_' + Date.now();
      sessionStorage.setItem('analytics_session_id', sessionId);
    }
    return sessionId;
  }

  async track(eventType, metadata = {}) {
    try {
      const payload = {
        event_type: eventType,
        page_url: window.location.pathname + window.location.search,
        referrer: document.referrer,
        session_id: this.sessionId,
        metadata: {
          ...metadata,
          timestamp: new Date().toISOString(),
          userAgent: navigator.userAgent,
          language: navigator.language,
          screenWidth: window.screen.width,
          screenHeight: window.screen.height
        }
      };

      // Send to backend
      await fetch('/api/analytics/track', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(localStorage.getItem('token') && {
            'Authorization': 'Bearer ' + localStorage.getItem('token')
          })
        },
        body: JSON.stringify(payload),
        keepalive: true
      });
    } catch (error) {
      // Silently fail - analytics should not break the app
    }
  }

  trackPageView() {
    this.track('page_view', {
      title: document.title,
      path: window.location.pathname
    });
  }

  trackAction(action, details = {}) {
    this.track('user_action', {
      action: action,
      ...details
    });
  }

  trackSkillAddition(skillName, skillType) {
    this.track('skill_added', {
      skill_name: skillName,
      skill_type: skillType
    });
  }

  trackMatchFound(matchCount) {
    this.track('match_found', {
      match_count: matchCount
    });
  }

  trackChatStarted() {
    this.track('chat_started');
  }

  trackAuth(method, success) {
    this.track('auth_event', {
      method: method,
      success: success
    });
  }

  trackQuizCompletion(skillName, level, score) {
    this.track('quiz_completed', {
      skill_name: skillName,
      level: level,
      score: score
    });
  }
}

// Create singleton instance
const analytics = new AnalyticsTracker();

// Auto-track page views on route change
export const initAnalytics = () => {
  if (analytics.initialized) return;
  
  analytics.initialized = true;
  
  // Track initial page view
  analytics.trackPageView();
  
  // Track page views on navigation
  let lastPath = window.location.pathname;
  
  const checkRouteChange = () => {
    const currentPath = window.location.pathname;
    if (currentPath !== lastPath) {
      lastPath = currentPath;
      analytics.trackPageView();
    }
  };
  
  // Check every 500ms for route changes
  setInterval(checkRouteChange, 500);
  
  // Track before unload
  window.addEventListener('beforeunload', () => {
    analytics.track('session_end');
  });
};

export default analytics;
