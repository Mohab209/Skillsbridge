// Analytics tracking utility
class AnalyticsTracker {
  constructor() {
    this.sessionId = this.getSessionId();
    this.initialized = false;
    this.userId = null;
  }

  getSessionId() {
    let sessionId = sessionStorage.getItem('analytics_session_id');
    if (!sessionId) {
      sessionId = 'sess_' + Math.random().toString(36).substr(2, 20) + '_' + Date.now();
      sessionStorage.setItem('analytics_session_id', sessionId);
    }
    return sessionId;
  }

  // Update user ID when logged in
  setUserId(userId) {
    this.userId = userId;
    sessionStorage.setItem('analytics_user_id', userId);
  }

  // Load user ID from storage
  loadUserId() {
    const stored = sessionStorage.getItem('analytics_user_id');
    if (stored) this.userId = stored;
  }

  // Detect device type
  getDeviceType() {
    const width = window.screen.width;
    if (width < 768) return 'mobile';
    if (width < 1024) return 'tablet';
    return 'desktop';
  }

  // Parse user agent
  parseUserAgent() {
    const ua = navigator.userAgent;
    let browser = 'Unknown';
    let os = 'Unknown';
    
    if (ua.includes('Edg')) browser = 'Edge';
    else if (ua.includes('Chrome')) browser = 'Chrome';
    else if (ua.includes('Firefox')) browser = 'Firefox';
    else if (ua.includes('Safari')) browser = 'Safari';
    
    if (ua.includes('Windows')) os = 'Windows';
    else if (ua.includes('Mac')) os = 'MacOS';
    else if (ua.includes('Linux')) os = 'Linux';
    else if (ua.includes('Android')) os = 'Android';
    else if (ua.includes('iOS')) os = 'iOS';
    
    return { browser, os };
  }

  async track(eventType, metadata = {}) {
    try {
      const { browser, os } = this.parseUserAgent();
      
      const payload = {
        event_type: eventType,
        page_url: window.location.pathname + window.location.search,
        referrer: document.referrer,
        session_id: this.sessionId,
        user_id: this.userId,
        metadata: {
          ...metadata,
          timestamp: new Date().toISOString(),
          language: navigator.language,
          device_type: this.getDeviceType(),
          browser: browser,
          os: os,
          screenWidth: window.screen.width,
          screenHeight: window.screen.height,
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight
        }
      };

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
      // Silent fail
    }
  }

  trackPageView() {
    this.track('page_view', {
      title: document.title,
      path: window.location.pathname,
      search: window.location.search,
      hash: window.location.hash
    });
  }

  trackAction(action, details = {}) {
    this.track('user_action', { action, ...details });
  }

  trackSkillAddition(skillName, skillType, level = null) {
    this.track('skill_added', {
      skill_name: skillName,
      skill_type: skillType,
      skill_level: level
    });
  }

  trackMatchFound(matchCount) {
    this.track('match_found', { match_count: matchCount });
  }

  trackChatStarted(otherUserId) {
    this.track('chat_started', { other_user_id: otherUserId });
  }

  trackAuth(method, success, userId = null) {
    this.track('auth_event', {
      method: method,
      success: success,
      user_id: userId
    });
    if (success && userId) {
      this.setUserId(userId);
    }
  }

  trackQuizCompletion(skillName, level, score) {
    this.track('quiz_completed', {
      skill_name: skillName,
      level: level,
      score: score
    });
  }

  trackLogout() {
    this.track('logout');
    this.userId = null;
    sessionStorage.removeItem('analytics_user_id');
  }

  trackError(errorMessage, pageUrl) {
    this.track('error', {
      error_message: errorMessage,
      page_url: pageUrl
    });
  }
}

const analytics = new AnalyticsTracker();

export const initAnalytics = () => {
  if (analytics.initialized) return;
  
  analytics.initialized = true;
  analytics.loadUserId();
  
  analytics.trackPageView();
  
  let lastPath = window.location.pathname;
  
  const checkRouteChange = () => {
    const currentPath = window.location.pathname;
    if (currentPath !== lastPath) {
      lastPath = currentPath;
      analytics.trackPageView();
    }
  };
  
  setInterval(checkRouteChange, 500);
  
  window.addEventListener('beforeunload', () => {
    analytics.track('session_end', {
      duration: Date.now() - performance.timing.navigationStart
    });
  });
  
  window.addEventListener('error', (e) => {
    analytics.trackError(e.message, window.location.pathname);
  });
};

export default analytics;
