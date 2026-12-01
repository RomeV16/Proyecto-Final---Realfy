// Cookie domain: use parent domain so api.realfy.app cookies work on app.realfy.app
export const COOKIE_DOMAIN = process.env.COOKIE_DOMAIN || undefined; // e.g., '.realfy.app'

export const COOKIE_OPTS_ACCESS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
  maxAge: 15 * 60 * 1000, // 15 minutes
  domain: COOKIE_DOMAIN,
};

export const COOKIE_OPTS_REFRESH = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
  maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
  domain: COOKIE_DOMAIN,
};
