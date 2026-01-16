// ============================================
// LIGHTHAUS V1 - GOOGLE AUTH HANDLER
// Full OAuth 2.0 implementation for Gmail & Calendar
// ============================================

import { ipcMain, BrowserWindow, shell, app } from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import * as https from 'https';
import * as http from 'http';
import { LighthausConfig, GoogleTokens } from '../../shared/types';

// Module-level state
let googleTokens: GoogleTokens | null = null;
let loadConfigFn: () => Promise<LighthausConfig>;

// Constants
const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/userinfo.email'
].join(' ');

const REDIRECT_PORT = 8234;
const REDIRECT_URI = `http://localhost:${REDIRECT_PORT}/oauth/callback`;

// ============================================
// TOKEN STORAGE
// ============================================

function getTokenPath(): string {
  const userDataPath = process.platform === 'darwin'
    ? path.join(app.getPath('home'), 'Library', 'Application Support', 'lighthaus')
    : path.join(app.getPath('home'), '.lighthaus');

  if (!fs.existsSync(userDataPath)) {
    fs.mkdirSync(userDataPath, { recursive: true });
  }

  return path.join(userDataPath, 'google-tokens.json');
}

function loadGoogleTokens(): GoogleTokens | null {
  try {
    const tokenPath = getTokenPath();
    if (fs.existsSync(tokenPath)) {
      const data = fs.readFileSync(tokenPath, 'utf8');
      return JSON.parse(data);
    }
  } catch (e) {
    console.error('[google-auth] Error loading tokens:', e);
  }
  return null;
}

function saveGoogleTokens(tokens: GoogleTokens): void {
  try {
    const tokenPath = getTokenPath();
    fs.writeFileSync(tokenPath, JSON.stringify(tokens, null, 2));
    googleTokens = tokens;
    console.log('[google-auth] Tokens saved successfully');
  } catch (e) {
    console.error('[google-auth] Error saving tokens:', e);
  }
}

function clearGoogleTokens(): void {
  try {
    const tokenPath = getTokenPath();
    if (fs.existsSync(tokenPath)) {
      fs.unlinkSync(tokenPath);
    }
    googleTokens = null;
    console.log('[google-auth] Tokens cleared');
  } catch (e) {
    console.error('[google-auth] Error clearing tokens:', e);
  }
}

// ============================================
// TOKEN REFRESH
// ============================================

async function refreshGoogleToken(config: LighthausConfig): Promise<GoogleTokens> {
  if (!googleTokens?.refresh_token) {
    throw new Error('No refresh token available');
  }

  const params = new URLSearchParams({
    client_id: config.googleClientId || '',
    client_secret: config.googleClientSecret || '',
    refresh_token: googleTokens.refresh_token,
    grant_type: 'refresh_token'
  });

  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: 'oauth2.googleapis.com',
      path: '/token',
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
    }, res => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const response = JSON.parse(data);
          if (response.error) {
            reject(new Error(response.error_description || response.error));
          } else {
            // Update tokens (keep existing refresh_token if not returned)
            const newTokens: GoogleTokens = {
              access_token: response.access_token,
              refresh_token: googleTokens!.refresh_token,
              expiry_date: Date.now() + response.expires_in * 1000
            };
            saveGoogleTokens(newTokens);
            resolve(newTokens);
          }
        } catch (e) {
          reject(new Error('Failed to parse token response'));
        }
      });
    });
    req.on('error', reject);
    req.write(params.toString());
    req.end();
  });
}

// ============================================
// GET ACCESS TOKEN (with auto-refresh)
// ============================================

export async function getGoogleAccessToken(): Promise<string> {
  if (!googleTokens) {
    googleTokens = loadGoogleTokens();
  }

  if (!googleTokens) {
    throw new Error('Not authenticated with Google');
  }

  // Refresh if expiring within 5 minutes
  if (googleTokens.expiry_date && googleTokens.expiry_date < Date.now() + 300000) {
    console.log('[google-auth] Token expiring soon, refreshing...');
    const config = await loadConfigFn();
    await refreshGoogleToken(config);
  }

  return googleTokens.access_token;
}

// ============================================
// GOOGLE API HELPER
// ============================================

export async function googleApi(endpoint: string, method: string = 'GET', body?: any): Promise<any> {
  const token = await getGoogleAccessToken();

  return new Promise((resolve, reject) => {
    const url = new URL(endpoint.startsWith('http') ? endpoint : 'https://www.googleapis.com' + endpoint);

    const options: https.RequestOptions = {
      hostname: url.hostname,
      path: url.pathname + url.search,
      method,
      headers: {
        'Authorization': 'Bearer ' + token,
        'Content-Type': 'application/json'
      }
    };

    const req = https.request(options, res => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          resolve(data);
        }
      });
    });

    req.on('error', reject);

    if (body) {
      req.write(JSON.stringify(body));
    }

    req.end();
  });
}

// ============================================
// OAUTH FLOW
// ============================================

function getGoogleAuthUrl(config: LighthausConfig): string {
  const params = new URLSearchParams({
    client_id: config.googleClientId || '',
    redirect_uri: REDIRECT_URI,
    response_type: 'code',
    scope: GOOGLE_SCOPES,
    access_type: 'offline',
    prompt: 'consent'
  });
  return 'https://accounts.google.com/o/oauth2/v2/auth?' + params.toString();
}

async function exchangeCodeForTokens(code: string, config: LighthausConfig): Promise<GoogleTokens> {
  const params = new URLSearchParams({
    code,
    client_id: config.googleClientId || '',
    client_secret: config.googleClientSecret || '',
    redirect_uri: REDIRECT_URI,
    grant_type: 'authorization_code'
  });

  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: 'oauth2.googleapis.com',
      path: '/token',
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
    }, res => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const response = JSON.parse(data);
          if (response.error) {
            reject(new Error(response.error_description || response.error));
          } else {
            const tokens: GoogleTokens = {
              access_token: response.access_token,
              refresh_token: response.refresh_token,
              expiry_date: Date.now() + response.expires_in * 1000
            };
            resolve(tokens);
          }
        } catch (e) {
          reject(new Error('Failed to parse token response'));
        }
      });
    });
    req.on('error', reject);
    req.write(params.toString());
    req.end();
  });
}

// ============================================
// IPC HANDLERS
// ============================================

export function registerGoogleAuthHandlers(
  mainWindow: BrowserWindow,
  getConfig: () => Promise<LighthausConfig>
): void {
  // Store config loader for later use
  loadConfigFn = getConfig;

  // Start Google OAuth flow
  ipcMain.handle('google-auth-start', async () => {
    const config = await getConfig();

    if (!config.googleClientId || !config.googleClientSecret) {
      return { success: false, error: 'Google credentials not configured. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to .env' };
    }

    return new Promise(resolve => {
      const server = http.createServer(async (req, res) => {
        const url = new URL(req.url || '', `http://localhost:${REDIRECT_PORT}`);

        if (url.pathname === '/oauth/callback') {
          const code = url.searchParams.get('code');
          const error = url.searchParams.get('error');

          if (error) {
            res.writeHead(200, { 'Content-Type': 'text/html' });
            res.end('<html><body><h1>Authentication Failed</h1><p>Error: ' + error + '</p><script>setTimeout(() => window.close(), 3000)</script></body></html>');
            server.close();
            resolve({ success: false, error });
            return;
          }

          if (code) {
            try {
              console.log('[google-auth] Received auth code, exchanging for tokens...');
              const tokens = await exchangeCodeForTokens(code, config);
              saveGoogleTokens(tokens);

              // Get user profile
              googleTokens = tokens;
              const profile = await googleApi('https://www.googleapis.com/oauth2/v2/userinfo');

              res.writeHead(200, { 'Content-Type': 'text/html' });
              res.end(`
                <html>
                <body style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; display: flex; justify-content: center; align-items: center; height: 100vh; margin: 0; background: #1a1a2e; color: white;">
                  <div style="text-align: center;">
                    <h1 style="color: #4ade80;">✓ Successfully Connected!</h1>
                    <p>Signed in as <strong>${profile.email}</strong></p>
                    <p style="color: #888;">You can close this window.</p>
                  </div>
                  <script>setTimeout(() => window.close(), 2000)</script>
                </body>
                </html>
              `);

              server.close();
              resolve({ success: true, email: profile.email });
            } catch (e: any) {
              console.error('[google-auth] Error exchanging code:', e);
              res.writeHead(200, { 'Content-Type': 'text/html' });
              res.end('<html><body><h1>Error</h1><p>' + e.message + '</p></body></html>');
              server.close();
              resolve({ success: false, error: e.message });
            }
          }
        }
      });

      server.listen(REDIRECT_PORT, () => {
        console.log('[google-auth] OAuth callback server listening on port', REDIRECT_PORT);
        shell.openExternal(getGoogleAuthUrl(config));
      });

      // Timeout after 2 minutes
      setTimeout(() => {
        server.close();
        resolve({ success: false, error: 'Authentication timeout' });
      }, 120000);
    });
  });

  // Check Google auth status
  ipcMain.handle('google-auth-status', async () => {
    const tokens = loadGoogleTokens();
    if (!tokens) {
      return { authenticated: false };
    }

    try {
      googleTokens = tokens;
      const profile = await googleApi('https://www.googleapis.com/oauth2/v2/userinfo');
      return { authenticated: true, email: profile.email };
    } catch (e: any) {
      console.error('[google-auth] Status check failed:', e);
      return { authenticated: false, error: e.message };
    }
  });

  // Google logout
  ipcMain.handle('google-auth-logout', async () => {
    clearGoogleTokens();
    return { success: true };
  });

  // Check if authenticated (simple boolean)
  ipcMain.handle('google-is-authenticated', async () => {
    const tokens = loadGoogleTokens();
    return !!tokens?.access_token;
  });
}
