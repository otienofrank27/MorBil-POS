// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { clearAuthToken, getAuthToken, setAuthToken } from '../src/services/apiClient';

describe('desktop authentication session storage', () => {
  afterEach(() => {
    clearAuthToken();
  });

  it('stores a valid session only for the current webview session', () => {
    const expiresAt = new Date(Date.now() + 60_000).toISOString();
    setAuthToken('session-token', expiresAt);

    expect(getAuthToken()).toBe('session-token');
    expect(window.sessionStorage.getItem('morbil_pos_auth_session_v1')).toContain('session-token');
    expect(window.localStorage.getItem('morbil_pos_auth_session_v1')).toBeNull();
  });

  it('does not retain expired or expiry-less authentication tokens', () => {
    setAuthToken('expired-token', new Date(Date.now() - 1_000).toISOString());

    expect(getAuthToken()).toBeNull();
    expect(window.sessionStorage.getItem('morbil_pos_auth_session_v1')).toBeNull();
    setAuthToken('unbounded-token');
    expect(getAuthToken()).toBeNull();
  });
});
