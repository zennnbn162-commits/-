import { Router, type Request, type Response } from 'express';
import { parseCookies } from '../security.ts';
import { socialOAuthService } from '../socialOAuthService.ts';
import {
  getRequestHostOrigin,
  isHttpsRequest,
  OAUTH_BIND_COOKIE,
  renderOAuthCallbackHtml,
  sanitizeText,
} from './utils.ts';

export function createAuthRouter(): Router {
  const router = Router();

  router.get('/auth/meta/start', async (req: Request, res: Response) => {
    const ticket = sanitizeText(req.query.ticket, 200);
    const redeemed = await socialOAuthService.redeemStartTicketAsync('meta', ticket);
    const fallbackTargetOrigin = socialOAuthService.resolveTargetOrigin(
      undefined,
      getRequestHostOrigin(req)
    );
    if (!redeemed.ok || !redeemed.authUrl || !redeemed.bindNonce) {
      res
        .status(400)
        .send(
          renderOAuthCallbackHtml(
            'instagram',
            false,
            redeemed.error || 'Недійсний старт OAuth2 для Meta.',
            fallbackTargetOrigin
          )
        );
      return;
    }
    res.cookie(OAUTH_BIND_COOKIE, redeemed.bindNonce, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isHttpsRequest(req),
      path: '/auth',
      maxAge: 10 * 60 * 1000,
    });
    res.redirect(302, redeemed.authUrl);
  });

  router.get('/auth/tiktok/start', async (req: Request, res: Response) => {
    const ticket = sanitizeText(req.query.ticket, 200);
    const redeemed = await socialOAuthService.redeemStartTicketAsync('tiktok', ticket);
    const fallbackTargetOrigin = socialOAuthService.resolveTargetOrigin(
      undefined,
      getRequestHostOrigin(req)
    );
    if (!redeemed.ok || !redeemed.authUrl || !redeemed.bindNonce) {
      res
        .status(400)
        .send(
          renderOAuthCallbackHtml(
            'tiktok',
            false,
            redeemed.error || 'Недійсний старт OAuth2 для TikTok.',
            fallbackTargetOrigin
          )
        );
      return;
    }
    res.cookie(OAUTH_BIND_COOKIE, redeemed.bindNonce, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isHttpsRequest(req),
      path: '/auth',
      maxAge: 10 * 60 * 1000,
    });
    res.redirect(302, redeemed.authUrl);
  });

  router.get(['/auth/meta/callback', '/auth/meta/callback/'], async (req: Request, res: Response) => {
    const code = sanitizeText(req.query.code, 1000);
    const state = sanitizeText(req.query.state, 128);
    const cookies = parseCookies(req);
    const bindNonce = cookies[OAUTH_BIND_COOKIE];
    const requestHostOrigin = getRequestHostOrigin(req);
    const fallbackTargetOrigin = socialOAuthService.resolveTargetOrigin(undefined, requestHostOrigin);

    res.clearCookie(OAUTH_BIND_COOKIE, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isHttpsRequest(req),
      path: '/auth',
    });

    if (!code || !state) {
      res
        .status(400)
        .send(
          renderOAuthCallbackHtml(
            'instagram',
            false,
            'Авторизацію Meta скасовано або не передано код.',
            fallbackTargetOrigin
          )
        );
      return;
    }

    const result = await socialOAuthService.exchangeCallbackCode(
      'meta',
      code,
      state,
      bindNonce,
      requestHostOrigin
    );
    const targetOrigin = socialOAuthService.resolveTargetOrigin(
      result.targetOrigin,
      requestHostOrigin
    );
    if (!result.ok) {
      res
        .status(400)
        .send(
          renderOAuthCallbackHtml(
            'instagram',
            false,
            result.error || 'Не вдалося завершити підключення Instagram / Meta.',
            targetOrigin
          )
        );
      return;
    }

    res.send(
      renderOAuthCallbackHtml(
        'instagram',
        true,
        'Instagram / Meta успішно підключено до NEXORA!',
        targetOrigin
      )
    );
  });

  router.get(['/auth/tiktok/callback', '/auth/tiktok/callback/'], async (req: Request, res: Response) => {
    const code = sanitizeText(req.query.code, 1000);
    const state = sanitizeText(req.query.state, 128);
    const cookies = parseCookies(req);
    const bindNonce = cookies[OAUTH_BIND_COOKIE];
    const requestHostOrigin = getRequestHostOrigin(req);
    const fallbackTargetOrigin = socialOAuthService.resolveTargetOrigin(undefined, requestHostOrigin);

    res.clearCookie(OAUTH_BIND_COOKIE, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isHttpsRequest(req),
      path: '/auth',
    });

    if (!code || !state) {
      res
        .status(400)
        .send(
          renderOAuthCallbackHtml(
            'tiktok',
            false,
            'Авторизацію TikTok скасовано або не передано код.',
            fallbackTargetOrigin
          )
        );
      return;
    }

    const result = await socialOAuthService.exchangeCallbackCode(
      'tiktok',
      code,
      state,
      bindNonce,
      requestHostOrigin
    );
    const targetOrigin = socialOAuthService.resolveTargetOrigin(
      result.targetOrigin,
      requestHostOrigin
    );
    if (!result.ok) {
      res
        .status(400)
        .send(
          renderOAuthCallbackHtml(
            'tiktok',
            false,
            result.error || 'Не вдалося завершити підключення TikTok.',
            targetOrigin
          )
        );
      return;
    }

    res.send(
      renderOAuthCallbackHtml(
        'tiktok',
        true,
        'TikTok успішно підключено до NEXORA!',
        targetOrigin
      )
    );
  });

  return router;
}
