import { BrowserWindow, session } from 'electron/main'

type OpenSiteInBrowserOptions = {
  pageUrl: string
  configPath: string
  recaptchaVersion?: 'v3' | 'v2'
  recaptchaAction?: string
  userAgent?: string
  title?: string
  partition?: string
  warmupMs?: number
  timeoutMs?: number
  proxy?: BrowserProxy | null
}

export type BrowserProxy = {
  host: string
  port: string
  username?: string
  password?: string
}

const MAX_PROXY_AUTH_ATTEMPTS = 3

const STANDARD_UA_PRODUCTS = ['Mozilla', 'AppleWebKit', 'Chrome', 'Safari']

const toBrowserUserAgent = (userAgent: string) =>
  userAgent
    .split(' ')
    .filter((token) => {
      const product = /^([\w.-]+)\/[\w.]+$/.exec(token)?.[1]
      return !product || STANDARD_UA_PRODUCTS.includes(product)
    })
    .join(' ')

export type OpenSiteInBrowserResult = {
  siteUrl: string
  config: unknown
  token: string
}

const buildScript = (configPath: string, version: 'v3' | 'v2' | '', action: string) => `
  (async () => {
    const res = await fetch(${JSON.stringify(configPath)} + '?_=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) throw new Error('Cannot load config, status ' + res.status);
    const config = await res.json();
    const recaptcha = (config && config.features && config.features.recaptcha) || {};
    const version = ${JSON.stringify(version)};
    const action = ${JSON.stringify(action)};

    const loadScript = (src) => new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.onload = resolve;
      script.onerror = () => reject(new Error('Cannot load reCAPTCHA script'));
      document.head.appendChild(script);
    });

    const ensureGrecaptcha = async (src) => {
      if (!(window.grecaptcha && window.grecaptcha.ready)) await loadScript(src);
      await new Promise((resolve) => window.grecaptcha.ready(resolve));
    };

    let token = '';

    if (version === 'v3' && recaptcha.v3SiteKey) {
      await ensureGrecaptcha('https://www.recaptcha.net/recaptcha/api.js?render=' + recaptcha.v3SiteKey);
      token = await window.grecaptcha.execute(recaptcha.v3SiteKey, { action });
    }

    if (version === 'v2' && recaptcha.v2SiteKey) {
      await ensureGrecaptcha('https://www.recaptcha.net/recaptcha/api.js?render=explicit');
      token = await new Promise((resolve, reject) => {
        const overlay = document.createElement('div');
        overlay.style.cssText = 'position:fixed;inset:0;z-index:999999;background:rgba(0,0,0,.65);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;font:16px sans-serif;color:#fff';
        const label = document.createElement('div');
        label.textContent = 'Please solve the captcha to continue login';
        const holder = document.createElement('div');
        overlay.appendChild(label);
        overlay.appendChild(holder);
        document.body.appendChild(overlay);
        window.grecaptcha.render(holder, {
          sitekey: recaptcha.v2SiteKey,
          callback: resolve,
          'expired-callback': () => reject(new Error('Captcha expired'))
        });
      });
    }

    return { siteUrl: location.origin, config, token };
  })()
`

export async function openSiteInBrowser({
  pageUrl,
  configPath,
  recaptchaVersion,
  recaptchaAction,
  userAgent,
  title,
  partition,
  warmupMs = 3_000,
  timeoutMs = 60_000,
  proxy
}: OpenSiteInBrowserOptions): Promise<OpenSiteInBrowserResult> {
  const isInteractive = recaptchaVersion === 'v2'
  const windowSession = session.fromPartition(partition ?? `site-${Date.now()}-${Math.random()}`)
  const effectiveUserAgent = userAgent ?? toBrowserUserAgent(windowSession.getUserAgent())

  await windowSession.setProxy(
    proxy
      ? { proxyRules: `${proxy.host}:${proxy.port}`, proxyBypassRules: '<local>' }
      : { mode: 'direct' }
  )
  await windowSession.closeAllConnections()

  const win = new BrowserWindow({
    show: isInteractive,
    width: 1100,
    height: 800,
    title: title ?? 'Pinnacle',
    autoHideMenuBar: true,
    webPreferences: {
      session: windowSession,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  if (isInteractive) {
    win.on('page-title-updated', (event) => event.preventDefault())
  }

  let proxyAuthAttempts = 0
  win.webContents.on('login', (event, _details, authInfo, callback) => {
    if (!authInfo.isProxy || !proxy) return
    event.preventDefault()
    proxyAuthAttempts++
    if (proxyAuthAttempts > MAX_PROXY_AUTH_ATTEMPTS) {
      callback()
      return
    }
    callback(proxy.username ?? '', proxy.password ?? '')
  })

  let closedByUser: () => void = () => {}
  const closed = new Promise<never>((_, reject) => {
    closedByUser = () =>
      reject(new Error('Captcha window was closed before the captcha was solved'))
  })
  win.on('closed', () => closedByUser())

  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timeout while opening ${pageUrl}`)), timeoutMs)
  })

  closed.catch(() => undefined)
  timeout.catch(() => undefined)

  try {
    const run = async () => {
      await win.loadURL(pageUrl, { userAgent: effectiveUserAgent })
      if (isInteractive) win.focus()
      else if (warmupMs > 0) await new Promise((resolve) => setTimeout(resolve, warmupMs))
      return (await win.webContents.executeJavaScript(
        buildScript(configPath, recaptchaVersion ?? '', recaptchaAction ?? ''),
        true
      )) as OpenSiteInBrowserResult
    }

    return await Promise.race([run(), timeout, closed])
  } finally {
    clearTimeout(timer)
    if (!win.isDestroyed()) win.destroy()
  }
}
